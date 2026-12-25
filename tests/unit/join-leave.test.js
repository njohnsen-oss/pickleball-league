// Phase 28, the league backend, on in-memory stores: joining with a name
// that's taken lets you try again, and leaving a private league (or being
// removed from it) stops its notices on your phones. Every name, email and
// passcode is made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const PL = await import(path.join(ROOT, 'plans.js'));

  const now = () => new Date(Date.parse('2026-12-24T15:00:00Z'));
  const users = [];
  const auth = { async getUser(token) { const u = users.find((x) => x.token === token); return u ? { id: u.id, email: u.email } : null; } };
  const stores = {};
  const handlers = {};
  // Made-up web push keys: only their shape matters here, nothing is sent.
  const { webcrypto } = require('crypto');
  const P = await import(path.join(ROOT, 'push.js'));
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env = {
    ADMIN_PASSCODE: 'admin-test-only',
    VAPID_PUBLIC_KEY: P.b64url(new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey))),
    VAPID_PRIVATE_KEY: (await webcrypto.subtle.exportKey('jwk', pair.privateKey)).d,
    VAPID_SUBJECT: 'mailto:league@example.test',
  };
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => now().getTime() }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env, now, sleep: async () => {}, auth }));
  const store = createMemoryPlatformStore({ storeFor, users: () => users, now });
  const handle = createPlatform({ store, leagueHandler, auth, now });
  const post = (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.7' });
  const err = (res) => (res && res.error) || '';
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };

  async function person(name, plan) {
    const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email: name.toLowerCase().replace(' ', '.') + '@example.com', token: 'tok-' + users.length };
    users.push(u);
    await store.saveAccount(u.id, { label: name, compPlan: plan || null });
    return u;
  }
  const opal = await person('Opal Operator', 'club');
  const pia = await person('Pia Pro', 'pro');
  const pat = await person('Pat Player');
  const fw = store.seedLeague({ slug: 'freightwise', name: 'Test Founders', isPublic: true, compPlan: 'club', ownerUserId: opal.id });
  await store.addMembership(fw.id, opal.id, 'owner');
  const made = await post({ action: 'createLeague', session: pia.token, name: 'Tuesday Dinkers', playerName: 'Pia Pro' });
  const L = made.league.slug;
  const code = made.league.inviteCode;
  await post({ action: 'addPlayer', league: L, session: pia.token, name: 'Pat Player' });
  const isIn = async (who) => Boolean(await store.membership(made.league.id || (await store.leagueBySlug(L)).id, who.id));

  // ---- A name that's taken ----
  const taken = await post({ action: 'joinLeague', session: pat.token, code, playerName: 'pat player' });
  ok(/already exists/.test(err(taken)), 'a taken name is refused: ' + err(taken));
  ok(!(await isIn(pat)), 'and they aren’t half in the league');
  const unclaimed = (await post({ action: 'previewInvite', session: pat.token, code })).unclaimed;
  const mine = unclaimed.find((p) => p.Name === 'Pat Player');
  const joined = await post({ action: 'joinLeague', session: pat.token, code, claimPlayerId: mine.PlayerId });
  ok(joined.ok && !joined.already && (await store.members(joined.league.id || (await store.leagueBySlug(L)).id)).some((m) => m.userId === pat.id && m.playerName === 'Pat Player'), 'picking their own player then works: ' + err(joined));
  ok(await isIn(pat), 'and they’re in');

  // ---- Notices of a private league you left ----
  const phone = async (n) => {
    const ua = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    return { endpoint: 'https://fcm.googleapis.com/fcm/send/made-up-' + n, keys: { p256dh: P.b64url(new Uint8Array(await webcrypto.subtle.exportKey('raw', ua.publicKey))), auth: P.b64url(webcrypto.getRandomValues(new Uint8Array(16))) } };
  };
  const phones = (slug) => storeFor(slug).db.pushSubscriptions.map((s) => s.endpoint.slice(-1)).sort().join('');
  const [one, two, three] = [await phone(1), await phone(2), await phone(3)];
  const on = (who, slug, sub) => post({ action: 'pushSubscribe', league: slug, session: who.token, subscription: sub, kinds: ['live', 'results', 'polls', 'mine'], pollsChoice: true, mineChoice: true });
  for (const [who, slug, sub] of [[pat, L, one], [pat, L, two], [pia, L, three], [pat, 'freightwise', one]]) ok((await on(who, slug, sub)).ok, 'notices on');
  ok(phones(L) === '123' && phones('freightwise') === '1', 'three phones follow the private league, one the founding one');
  ok((await post({ action: 'leaveLeague', league: L, session: pat.token })).ok, 'Pat leaves');
  ok(phones(L) === '3', 'its notices stop on both of Pat’s phones, not on Pia’s');
  ok(phones('freightwise') === '1', 'and the founding league’s stay: anyone may follow a public league');
  await post({ action: 'joinLeague', session: pat.token, code, claimPlayerId: mine.PlayerId });
  await on(pat, L, one);
  ok(phones(L) === '13', 'back in, notices on again');
  ok(!err(await post({ action: 'removeMember', league: L, session: pia.token, userId: pat.id })) && phones(L) === '3', 'being removed stops them too');
  // A phone that followed the league before phones were tied to a person.
  storeFor(L).db.pushSubscriptions.push({ endpoint: two.endpoint, p256dh: 'x', auth: 'y', kinds: ['results'], userId: null });
  ok(/private/i.test(err(await post({ action: 'pushSubscribe', league: L, session: pat.token, subscription: one, kinds: ['results'] }))), 'someone outside can’t turn them on');
  ok((await post({ action: 'pushUnsubscribe', league: L, session: pat.token, endpoint: two.endpoint })).ok && phones(L) === '3', 'but can always turn them off');

  // ---- One small wording ----
  ok(/^Tournament brackets are on Pro and up/.test(PL.upgradeError('brackets', 'free').message) && /^Live scoring is on Lite and up/.test(PL.upgradeError('liveScoring', 'free').message), 'brackets are, live scoring is');

  console.log('PASS join-leave: ' + checks + ' checks');
})().catch((e) => { console.error(e); process.exit(1); });
