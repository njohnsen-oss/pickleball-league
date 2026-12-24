// Web push notifications (Phase 18d): "A game is live", "Result: ...".
// Phones subscribe from Settings (js/push.js on the site); this sends to the
// browsers' push services (Apple, Google, Mozilla, Microsoft) with the
// standard encryption (RFC 8291, aes128gcm) and VAPID sign-in (RFC 8292),
// using only WebCrypto, so the same code runs in the Edge Function (Deno)
// and in the Node tests. No push company account or fee.
//
// Keys: the Edge Function secret VAPID_KEYS, which holds both lines that
// tools/push-keys.html copies, or VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY as
// two secrets (base64url: the 65-byte public point and the 32-byte private
// number). Noah makes and sets them; until then the site says notifications
// aren't on.
// VAPID_SUBJECT (optional) is a mailto: or https: contact for the push
// services; without it they get the site's support page.

const enc = new TextEncoder();

export function b64url(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text) {
  const s = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  parts.forEach((p) => { out.set(p, at); at += p.length; });
  return out;
}

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// The push services a subscription may point at. Anything else is refused,
// so nobody can make the league server send requests to other sites.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function checkSubscription(sub) {
  if (!sub || typeof sub !== 'object') throw new Error('Notifications: send the browser’s subscription');
  const endpoint = String(sub.endpoint || '');
  let url;
  try { url = new URL(endpoint); } catch (err) { throw new Error('Notifications: that subscription isn’t a web address'); }
  if (url.protocol !== 'https:' || endpoint.length > 1000) throw new Error('Notifications: that subscription isn’t usable');
  if (!PUSH_HOSTS.some((re) => re.test(url.hostname))) throw new Error('Notifications: this browser’s push service isn’t supported');
  const keys = sub.keys || {};
  const p256dh = String(keys.p256dh || '');
  const auth = String(keys.auth || '');
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || fromB64url(p256dh).length !== 65) throw new Error('Notifications: the subscription’s key is missing');
  if (!/^[A-Za-z0-9_-]{16,32}$/.test(auth) || fromB64url(auth).length !== 16) throw new Error('Notifications: the subscription’s secret is missing');
  return { endpoint, p256dh, auth };
}

// 'polls' (Phase 22) is the "Who's playing?" polls. 'mine' (Phase 25) is news
// for one person: their trial is about to end, or someone offers them a league.
// 'recaps' (Phase 27) is the weekly or monthly recap, when one comes out.
export const PUSH_KINDS = ['polls', 'live', 'results', 'recaps', 'mine'];

export function cleanKinds(kinds) {
  const list = Array.isArray(kinds) ? kinds.map(String) : [];
  const picked = PUSH_KINDS.filter((k) => list.indexOf(k) !== -1);
  if (!picked.length) throw new Error('Notifications: pick at least one kind');
  return picked;
}

// The league's keys, or null until a usable pair is saved.
// Only text that is exactly a key gets through: the public one is handed to
// every phone, so a secret with anything else in it (say, both keys pasted
// into one box) must never be passed on.
// Allowed for: spaces and line breaks a phone's paste can add or lose.
export function vapidFrom(getEnv, siteUrl = SITE_URL) {
  const read = (k) => String(getEnv(k) || '').replace(/\s+/g, '');
  const both = /^VAPID_PUBLIC_KEY=([A-Za-z0-9_-]{87})VAPID_PRIVATE_KEY=([A-Za-z0-9_-]{43})$/.exec(read('VAPID_KEYS'));
  const publicKey = both ? both[1] : read('VAPID_PUBLIC_KEY');
  const privateKey = both ? both[2] : read('VAPID_PRIVATE_KEY');
  // 65 bytes starting with 4 always begin with B in base64url.
  if (!/^B[A-Za-z0-9_-]{86}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return null;
  let subject = read('VAPID_SUBJECT');
  if (/^[^:@/]+@[^:@/]+$/.test(subject)) subject = 'mailto:' + subject;
  if (!/^(mailto:|https:)/i.test(subject)) subject = new URL('support.html', siteUrl).href; // Apple refuses anything else
  return { publicKey, privateKey, subject };
}

// Do the two saved keys belong together? 'ok', 'missing' (nothing saved),
// 'unusable' (something saved, not a pair of keys) or 'mismatch'. Says
// nothing about the keys themselves, so it can be read by anyone.
export async function vapidCheck(getEnv) {
  const vapid = vapidFrom(getEnv);
  if (!vapid) return ['VAPID_KEYS', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].some((k) => getEnv(k)) ? 'unusable' : 'missing';
  try {
    const token = /t=([^.]+\.[^.]+)\.([^,]+),/.exec(await vapidHeader('https://example.com/', vapid, 0));
    const pub = await crypto.subtle.importKey('raw', fromB64url(vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(token[2]), enc.encode(token[1])) ? 'ok' : 'mismatch';
  } catch (err) {
    return 'mismatch';
  }
}

// RFC 8291: encrypts `payload` for one subscription. Returns the request body.
export async function encryptPayload(payload, p256dh, authSecret, { salt, serverKeys } = {}) {
  const uaPublic = fromB64url(p256dh);
  const auth = fromB64url(authSecret);
  const keys = serverKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));

  const prkKey = await hmac(auth, ecdhSecret);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const saltBytes = salt || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(saltBytes, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const plain = concat(enc.encode(payload), new Uint8Array([2])); // one record, no padding
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, plain));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(saltBytes, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

// RFC 8292: the VAPID Authorization header for one push service.
export async function vapidHeader(endpoint, { publicKey, privateKey, subject }, nowSec) {
  const pub = fromB64url(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY isn’t a P-256 public key');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), d: privateKey, ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 60 * 60, sub: subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${publicKey}`;
}

// Phase 18i: what goes to the phone. web_push 8030 is Declarative Web Push
// (iPhone and iPad from iOS 18.4): the phone shows the notice from these
// words by itself, and a tap opens `navigate` in the app. Phones without it
// read the plain fields (service-worker.js).
// Phase 22: no `mutable`. With it, an iPhone hands the notice to the service
// worker with no data at all, and the notice came out blank.
export const SITE_URL = 'https://njohnsen-oss.github.io/pickleball-league/';

export function pushPayload(message, siteUrl = SITE_URL) {
  const base = new URL(siteUrl);
  if (base.protocol !== 'https:') throw new Error('SITE_URL must be https');
  const navigate = new URL(message.url || 'index.html', base).href;
  const notification = { title: message.title, body: message.body, navigate, lang: 'en-US', dir: 'ltr' };
  if (message.tag) notification.tag = message.tag;
  return {
    web_push: 8030,
    notification,
    kind: message.kind, title: message.title, body: message.body, url: message.url, tag: message.tag,
  };
}

export async function sendOne(sub, message, vapid, { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000), siteUrl = SITE_URL } = {}) {
  const body = await encryptPayload(JSON.stringify(pushPayload(message, siteUrl)), sub.p256dh, sub.auth);
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapid, nowSec),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(message.ttl || 3600),
      Urgency: message.kind === 'live' ? 'high' : 'normal',
    },
    body,
  });
  // Why a push service refused (a wrong key, a bad contact): the log gets the
  // service and its reason, never the phone's address or the words sent.
  if (res.status >= 400 && res.status !== 404 && res.status !== 410) {
    const why = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
    console.error('push refused by ' + new URL(sub.endpoint).hostname + ': ' + res.status + ' ' + String(why).replace(/\s+/g, ' ').slice(0, 200));
  }
  return res.status;
}

// Phase 22: a tapped notice opens its own league, whichever league the phone
// was looking at (js/config.js reads ?league=).
export function inLeague(url, slug) {
  if (!slug || /[?&]league=/.test(url)) return url;
  const [rest, hash] = String(url).split('#');
  return rest + (rest.includes('?') ? '&' : '?') + 'league=' + encodeURIComponent(slug) + (hash ? '#' + hash : '');
}

// What a notice says. Names are shortened to first names, like the TV.
// Phase 22b: each one reads like a sentence, with no line breaks, no periods
// and no "Tap to…" (polls.js pollMessage does the same).
const firstName = (n) => String(n || '').trim().split(/\s+/)[0];
const sideLabel = (names) => names.filter(Boolean).map(firstName).join(' & ');

export function liveStartedMessage(setup) {
  const a = (setup.teams && setup.teams.A && setup.teams.A.name) || sideLabel(setup.sideA || []);
  const b = (setup.teams && setup.teams.B && setup.teams.B.name) || sideLabel(setup.sideB || []);
  return { kind: 'live', title: 'A game is live', body: `Watch ${a} take on ${b}`, url: 'live-view.html', tag: 'live', ttl: 1800 };
}

export function resultMessage(game) {
  const a = sideLabel([game.SideA_Player1, game.SideA_Player2]);
  const b = sideLabel([game.SideB_Player1, game.SideB_Player2]);
  const sa = Number(game.ScoreA);
  const sb = Number(game.ScoreB);
  const body = sa >= sb ? `${a} beat ${b} ${sa}–${sb}` : `${b} beat ${a} ${sb}–${sa}`;
  return { kind: 'results', title: 'New result', body, url: 'history.html', tag: 'result-' + game.GameId, ttl: 6 * 3600 };
}

// Sends one notice to every phone that picked its kind, and forgets phones
// whose subscription the push service says is gone (404 or 410).
// `slug` is the league the notices belong to.
// find and forget (Phase 25) take the place of the league's list of phones:
// personSender below uses them.
export function createPushSender({ store, env, fetchImpl, nowSec, slug = '', find, forget }) {
  const getEnv = (k) => (typeof env === 'function' ? env(k) : env[k]);
  return async function send(notice) {
    // The site the notice opens; SITE_URL changes it (a test site, a new domain).
    const siteUrl = getEnv('SITE_URL') || SITE_URL;
    const vapid = vapidFrom(getEnv, siteUrl);
    if (!vapid) return { sent: 0, skipped: 'not set up' };
    const message = { ...notice, url: inLeague(notice.url || 'index.html', slug) };
    const subs = await (find ? find(notice) : store.read((tx) => tx.pushSubscriptions(message.kind)));
    let sent = 0;
    let failed = 0;
    const gone = [];
    await Promise.all(subs.map(async (sub) => {
      try {
        const status = await sendOne(sub, message, vapid, { fetchImpl, nowSec: nowSec ? nowSec() : undefined, siteUrl });
        if (status === 404 || status === 410) gone.push(sub.endpoint);
        else if (status >= 200 && status < 300) sent += 1;
        else failed += 1;
      } catch (err) {
        failed += 1;
        console.error('push failed: ' + (err && err.message ? err.message : 'error'));
      }
    }));
    if (gone.length) {
      if (forget) await forget(gone);
      else await store.write(async (tx) => { for (const e of gone) await tx.removePushSubscription(e); });
    }
    return { sent, removed: gone.length, failed };
  };
}

// Phase 25: sends a notice to one person's phones, whichever leagues they
// turned notifications on for (each phone once). `phones` is platform-*.js:
// personPhones(userId) and forgetPhones(endpoints).
export function createPersonSender({ phones, env, fetchImpl, nowSec }) {
  return (userId, notice) => createPushSender({
    env, fetchImpl, nowSec, find: () => phones.personPhones(userId), forget: (gone) => phones.forgetPhones(gone),
  })(notice);
}
