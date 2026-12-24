// Phase 18d: web push notifications in the Supabase backend.
// - push.js encrypts a notice so a browser can read it (RFC 8291): checked by
//   decrypting it here with the "browser's" keys.
// - The VAPID sign-in (RFC 8292) verifies with the public key.
// - Subscriptions: only real push services, only the known kinds; turned off
//   until the VAPID keys are set.
// - Notices: one per saved game (not again on a retried Save), one when a live
//   game starts, none for each tap; gone phones are forgotten.
// All keys here are made up for the test and thrown away.
const assert = require('assert');
const path = require('path');
const { webcrypto: crypto } = require('crypto');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';
const enc = new TextEncoder();
const dec = new TextDecoder();

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
const concat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; p.forEach((x) => { o.set(x, i); i += x.length; }); return o; };

// What a browser does with a push message (RFC 8291), written independently.
async function browserDecrypt(body, ua) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.keys.privateKey, 256));
  const prkKey = await hmac(ua.auth, secret);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), ua.publicRaw, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
  assert.strictEqual(plain[plain.length - 1], 2, 'last record ends with the 0x02 delimiter');
  return { rs, text: dec.decode(plain.slice(0, -1)) };
}

(async () => {
  const P = await import(path.join(ROOT, 'push.js'));
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };

  // Made-up keys: the league's VAPID pair, and a "browser" subscription.
  const vapidKeys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const vapid = {
    publicKey: P.b64url(new Uint8Array(await crypto.subtle.exportKey('raw', vapidKeys.publicKey))),
    privateKey: (await crypto.subtle.exportKey('jwk', vapidKeys.privateKey)).d,
    subject: 'mailto:league@example.test',
  };
  async function newBrowser(endpoint) {
    const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    return { keys, publicRaw, auth, subscription: { endpoint, keys: { p256dh: P.b64url(publicRaw), auth: P.b64url(auth) } } };
  }
  const phone = await newBrowser('https://web.push.apple.com/QGuessThisIsAToken');

  // 1. Encryption: the browser reads exactly what was sent.
  const body = await P.encryptPayload('{"title":"A game is live"}', phone.subscription.keys.p256dh, phone.subscription.keys.auth);
  const opened = await browserDecrypt(body, phone);
  ok(opened.text === '{"title":"A game is live"}', 'browser decrypts the notice');
  ok(opened.rs === 4096, 'record size 4096');
  const again = await P.encryptPayload('{"title":"A game is live"}', phone.subscription.keys.p256dh, phone.subscription.keys.auth);
  ok(P.b64url(again) !== P.b64url(body), 'a fresh salt and key every time');

  // 2. VAPID: a JWT for the push service's origin, signed by the league's key.
  const nowSec = 1_800_000_000;
  const header = await P.vapidHeader(phone.subscription.endpoint, vapid, nowSec);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  ok(m && m[4] === vapid.publicKey, 'header carries the public key');
  const claims = JSON.parse(dec.decode(P.fromB64url(m[2])));
  ok(claims.aud === 'https://web.push.apple.com' && claims.sub === vapid.subject && claims.exp === nowSec + 43200, 'claims');
  ok(JSON.parse(dec.decode(P.fromB64url(m[1]))).alg === 'ES256', 'ES256');
  const verified = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vapidKeys.publicKey, P.fromB64url(m[3]), enc.encode(m[1] + '.' + m[2]));
  ok(verified, 'signature verifies with the public key');

  // 3. Subscriptions are checked.
  ok(P.checkSubscription(phone.subscription).endpoint === phone.subscription.endpoint, 'Apple endpoint accepted');
  for (const host of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) {
    ok(P.checkSubscription({ ...phone.subscription, endpoint: host }), 'accepted ' + host);
  }
  for (const bad of ['http://fcm.googleapis.com/x', 'https://example.com/push', 'https://push.apple.com.evil.test/x', 'https://127.0.0.1/x', 'not a url']) {
    assert.throws(() => P.checkSubscription({ ...phone.subscription, endpoint: bad }), /Notifications/, 'refused ' + bad); checks += 1;
  }
  assert.throws(() => P.checkSubscription({ endpoint: phone.subscription.endpoint, keys: { p256dh: 'short', auth: phone.subscription.keys.auth } }), /key/); checks += 1;
  assert.throws(() => P.cleanKinds(['spam']), /at least one/); checks += 1;
  ok(P.cleanKinds(['recaps', 'mine', 'results', 'live', 'spam', 'polls']).join() === 'polls,live,results,recaps,mine', 'kinds kept in order, unknown dropped');

  // Phase 22: secrets pasted on a phone, with the odd space or line break.
  const pasted = (o) => P.vapidFrom((k) => o[k]);
  const clean = pasted({ VAPID_PUBLIC_KEY: vapid.publicKey + '\n', VAPID_PRIVATE_KEY: ' ' + vapid.privateKey, VAPID_SUBJECT: 'mailto: league@example.test ' });
  ok(clean.publicKey === vapid.publicKey && clean.privateKey === vapid.privateKey && clean.subject === 'mailto:league@example.test', 'stray spaces dropped');
  const pair = { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey };
  ok(pasted({ ...pair, VAPID_SUBJECT: 'league@example.test' }).subject === 'mailto:league@example.test', 'a bare email gets mailto:');
  ok(pasted(pair).subject === 'https://njohnsen-oss.github.io/pickleball-league/support.html', 'no contact set: the support page');
  ok(pasted({ ...pair, VAPID_SUBJECT: 'nonsense' }).subject.startsWith('https://'), 'a contact Apple would refuse is replaced');
  ok(pasted({ VAPID_PUBLIC_KEY: vapid.publicKey }) === null && pasted({ VAPID_PRIVATE_KEY: vapid.privateKey }) === null, 'half a pair is not set up');

  // Both lines from the key page in one secret, however the paste kept them.
  const lines = [`VAPID_PUBLIC_KEY=${vapid.publicKey}`, `VAPID_PRIVATE_KEY=${vapid.privateKey}`];
  for (const gap of ['\n', '\r\n', ' ', '']) {
    const got = pasted({ VAPID_KEYS: lines.join(gap) + gap });
    ok(got && got.publicKey === vapid.publicKey && got.privateKey === vapid.privateKey, 'both keys in VAPID_KEYS, joined by ' + JSON.stringify(gap));
  }
  // The same text in the public key's box is never used: phones are handed
  // the public key, and this one holds the private one too.
  const spilled = { VAPID_PUBLIC_KEY: lines.join(''), VAPID_PRIVATE_KEY: vapid.privateKey };
  ok(pasted(spilled) === null, 'both keys in the public box are refused');
  const spill = createHandler({ store: createMemoryStore({}), env: spilled, now: () => new Date(), sleep: async () => {} });
  const answer = await spill({ method: 'GET', params: { action: 'pushKey' } });
  ok(answer.publicKey === null && answer.keys === 'unusable' && !JSON.stringify(answer).includes(vapid.privateKey), 'the private key never reaches a phone: ' + answer.keys);
  const strangers = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const check = (o) => P.vapidCheck((k) => o[k]);
  ok(await check(pair) === 'ok' && await check({}) === 'missing', 'a working pair, and nothing saved');
  ok(await check({ ...pair, VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', strangers.privateKey)).d }) === 'mismatch', 'halves of two pairs');

  // Phase 22: a notice opens its own league.
  ok(P.inLeague('history.html', 'pro-test') === 'history.html?league=pro-test', 'league added');
  ok(P.inLeague('polls.html?league=x#poll-1', 'pro-test') === 'polls.html?league=x#poll-1', 'a league already there stays');
  ok(P.inLeague('a.html?b=1#c', 'l') === 'a.html?b=1&league=l#c' && P.inLeague('a.html', '') === 'a.html', 'query and hash kept');

  // 4. The handler: off until the keys are set, then subscribe and unsubscribe.
  let clock = Date.parse('2026-12-20T01:00:00Z');
  const now = () => new Date(clock);
  const store = createMemoryStore({ now: () => clock });
  const sent = [];
  const env = { ADMIN_PASSCODE: A, SCORER_PASSCODE: S };
  const handle = createHandler({ store, env, now, sleep: async () => {}, notify: (msg) => sent.push(msg) });
  const post = (b) => handle({ method: 'POST', body: JSON.stringify(b), client: '203.0.113.5' });
  const get = (params) => handle({ method: 'GET', params });

  ok((await get({ action: 'pushKey' })).publicKey === null, 'no key until set');
  ok(/aren’t turned on/.test((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['live'] })).error), 'subscribe refused until set');
  env.VAPID_PUBLIC_KEY = vapid.publicKey;
  ok((await get({ action: 'pushKey' })).publicKey === null, 'still off with only half the pair');
  Object.assign(env, { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: vapid.subject });
  ok((await get({ action: 'pushKey' })).publicKey === vapid.publicKey, 'public key handed out');
  ok((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['live', 'results'], pollsChoice: true, recapsChoice: true, mineChoice: true })).ok, 'subscribed');
  ok(store.db.pushSubscriptions.length === 1 && store.db.pushSubscriptions[0].kinds.join() === 'live,results', 'stored with kinds');
  ok((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['results'], pollsChoice: true, recapsChoice: true, mineChoice: true })).kinds.join() === 'results', 'changing kinds');
  ok((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['results'], pollsChoice: true })).kinds.join() === 'results,recaps,mine', 'a page that can’t show the recaps or the personal choice leaves them on');
  ok((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['results'] })).kinds.join() === 'polls,results,recaps,mine', 'a phone on the older page still gets polls, recaps and news for its owner');
  ok(/at least one/.test((await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: [] })).error), 'nothing picked is refused');
  ok((await post({ action: 'pushStatus', endpoint: phone.subscription.endpoint })).kinds.join() === 'polls,results,recaps,mine', 'the phone can look up what it gets');
  ok((await post({ action: 'pushStatus', endpoint: 'https://web.push.apple.com/someone-else' })).kinds === null, 'a phone this league doesn’t know');
  ok(store.db.pushSubscriptions.length === 1, 'same phone, one row');
  ok(/isn’t supported/.test((await post({ action: 'pushSubscribe', subscription: { ...phone.subscription, endpoint: 'https://example.com/x' }, kinds: ['live'] })).error), 'other sites refused');
  ok((await post({ action: 'pushUnsubscribe', endpoint: phone.subscription.endpoint })).ok && store.db.pushSubscriptions.length === 0, 'unsubscribed');

  // 5. Notices: a saved game, once; a live game when it starts, not every tap.
  for (const name of ['Avery Test', 'Blake Test', 'Casey Test', 'Drew Test']) await post({ action: 'addPlayer', passcode: A, name });
  const game = { action: 'logGame', passcode: S, requestId: 'r-push-1', date: now().toISOString(), format: 'Doubles', sideAPlayers: ['Avery Test', 'Blake Test'], sideBPlayers: ['Casey Test', 'Drew Test'], scoreA: 7, scoreB: 11 };
  ok(!(await post(game)).error, 'game saved');
  ok(sent.length === 1 && sent[0].kind === 'results' && sent[0].body === 'Casey & Drew beat Avery & Blake 11–7', 'result notice: ' + JSON.stringify(sent[0]));
  await post(game);
  ok(sent.length === 1, 'a retried save is not announced twice');
  const setup = { format: 'Doubles', sideA: ['Avery Test', 'Blake Test'], sideB: ['Casey Test', 'Drew Test'], firstServingSide: 'A', target: 11, startedAt: clock };
  const live = { requestId: 'live-1', setup, events: [], saved: null };
  ok((await post({ action: 'pushLive', passcode: S, live, fresh: true })).ok, 'live game pushed');
  ok(sent.length === 2 && sent[1].kind === 'live' && sent[1].body === 'Watch Avery & Blake take on Casey & Drew' && sent[1].url === 'live-view.html', 'live notice');
  const v = (await post({ action: 'pushLive', passcode: S, live: { ...live, events: [{ result: 'Point', at: clock }] }, fresh: true })).version;
  ok(v && sent.length === 2, 'a tap is not announced');
  await post({ action: 'pushLive', passcode: S, live, fresh: true });
  ok(sent.length === 2, 'the same game again is not announced');
  await post({ action: 'pushLive', passcode: S, live: { ...live, requestId: 'live-2' }, fresh: true });
  ok(sent.length === 3 && sent[2].kind === 'live', 'the next game is announced');
  ok(/Incorrect|passcode/i.test((await post({ action: 'pushLive', passcode: 'nope', live: { ...live, requestId: 'live-3' }, fresh: true })).error) && sent.length === 3, 'a refused push announces nothing');

  // 6. Sending: to each phone that picked the kind; gone phones are forgotten.
  const other = await newBrowser('https://fcm.googleapis.com/fcm/send/gone-phone');
  const third = await newBrowser('https://updates.push.services.mozilla.com/wpush/v2/live-only');
  await post({ action: 'pushSubscribe', subscription: phone.subscription, kinds: ['results'], pollsChoice: true });
  await post({ action: 'pushSubscribe', subscription: other.subscription, kinds: ['results', 'live'] });
  await post({ action: 'pushSubscribe', subscription: third.subscription, kinds: ['live'] });
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { status: url.includes('gone-phone') ? 410 : 201 };
  };
  const sendPush = P.createPushSender({ store, env, fetchImpl, nowSec: () => nowSec, slug: 'pro-test' });
  const result = await sendPush(P.resultMessage({ GameId: 'g9', SideA_Player1: 'Avery Test', SideB_Player1: 'Casey Test', ScoreA: 11, ScoreB: 4 }));
  ok(result.sent === 1 && result.removed === 1 && result.failed === 0, 'one sent, one gone: ' + JSON.stringify(result));
  ok(calls.length === 2 && calls.every((c) => !c.url.includes('live-only')), 'only phones that picked results');
  const h = calls.find((c) => c.url === phone.subscription.endpoint).opts.headers;
  ok(h['Content-Encoding'] === 'aes128gcm' && /^vapid t=/.test(h.Authorization) && h.TTL === '21600' && h.Urgency === 'normal', 'push headers');
  const delivered = await browserDecrypt(calls.find((c) => c.url === phone.subscription.endpoint).opts.body, phone);
  const msg = JSON.parse(delivered.text);
  ok(msg.title === 'New result' && msg.body === 'Avery beat Casey 11–4' && msg.url === 'history.html?league=pro-test', 'phone reads the result: ' + delivered.text);
  // Phase 18i: the same notice as Declarative Web Push, for iPhones to show by themselves.
  // Not mutable: that hands an iPhone's service worker a notice with no data (blank).
  ok(msg.web_push === 8030 && !('mutable' in msg), 'declarative web push marker');
  ok(msg.notification && msg.notification.title === 'New result' && msg.notification.body === 'Avery beat Casey 11–4'
    && msg.notification.navigate === 'https://njohnsen-oss.github.io/pickleball-league/history.html?league=pro-test'
    && msg.notification.tag === 'result-g9', 'declarative notice: ' + JSON.stringify(msg.notification));
  env.SITE_URL = 'https://example.org/test-league/';
  const viaTestSite = P.pushPayload(P.liveStartedMessage(setup), env.SITE_URL);
  ok(viaTestSite.notification.navigate === 'https://example.org/test-league/live-view.html', 'SITE_URL changes where it opens');
  delete env.SITE_URL;
  let refused = false;
  try { P.pushPayload(P.liveStartedMessage(setup), 'http://example.org/'); } catch (e) { refused = true; }
  ok(refused, 'a plain http site is refused');
  ok(!store.db.pushSubscriptions.some((s) => s.endpoint === other.subscription.endpoint), 'gone phone forgotten');

  // Phase 22: a push service that refuses is counted, kept, and logged with
  // its reason but not the phone's address.
  const logged = [];
  const errLog = console.error;
  console.error = (line) => logged.push(String(line));
  const refusing = P.createPushSender({ store, env, nowSec: () => nowSec, fetchImpl: async () => ({ status: 403, text: async () => '{"reason":"BadJwtToken"}' }) });
  const turnedDown = await refusing(P.liveStartedMessage(setup));
  const down = P.createPushSender({ store, env, nowSec: () => nowSec, fetchImpl: async () => { throw new Error('no answer'); } });
  const noAnswer = await down(P.liveStartedMessage(setup));
  console.error = errLog;
  ok(turnedDown.sent === 0 && turnedDown.failed === 1 && turnedDown.removed === 0, 'refused: ' + JSON.stringify(turnedDown));
  ok(noAnswer.failed === 1, 'no answer counts as failed');
  ok(/updates\.push\.services\.mozilla\.com: 403 .*BadJwtToken/.test(logged[0]) && !logged[0].includes('live-only'), 'log: ' + logged[0]);
  ok(store.db.pushSubscriptions.some((s) => s.endpoint === third.subscription.endpoint), 'a refused phone is kept');

  delete env.VAPID_PRIVATE_KEY;
  ok((await sendPush(P.liveStartedMessage(setup))).skipped === 'not set up', 'nothing sent without the keys');

  console.log(`PUSH BACKEND TESTS PASSED (${checks} checks)`);
})().catch((e) => { console.error(e); process.exit(1); });
