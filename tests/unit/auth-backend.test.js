// Phase 17: player sign-in in the Supabase backend.
// Runs the league handler on the in-memory store with a fake clock and a fake
// Supabase Auth, plus the real auth-supabase.js against a fake fetch.
// Names, emails, codes and passcodes here are all made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';

function fakeAuth() {
  const users = {}; // email -> { id, email }
  const codes = {}; // email -> code
  const tokens = {}; // token -> user id
  const passwords = {}; // user id -> password (made up)
  let n = 0;
  const sessionFor = (user) => {
    const token = 'tok-' + user.id + '-' + (n += 1);
    tokens[token] = user.id;
    return { accessToken: token, refreshToken: 'ref-' + token, expiresAt: 4102444800, user: { id: user.id, email: user.email } };
  };
  return {
    sent: [],
    users,
    async sendCode(email) {
      if (!users[email]) users[email] = { id: '00000000-0000-4000-8000-' + String(Object.keys(users).length + 1).padStart(12, '0'), email };
      codes[email] = String(111111 * (Object.keys(users).length % 9 + 1)).slice(0, 6);
      this.sent.push(email);
    },
    codeFor(email) { return codes[email]; },
    async verifyCode(email, code) {
      if (!codes[email] || codes[email] !== code) {
        const err = new Error('That code didn’t work or has expired.');
        err.wrongGuess = true;
        throw err;
      }
      delete codes[email];
      return sessionFor(users[email]);
    },
    async refresh(refreshToken) {
      const token = String(refreshToken).replace(/^ref-/, '');
      const id = tokens[token];
      if (!id) throw new Error('Your sign-in has run out. Sign in again.');
      delete tokens[token];
      return sessionFor(Object.values(users).filter((u) => u.id === id)[0]);
    },
    async getUser(token) {
      const id = tokens[token];
      const user = id && Object.values(users).filter((u) => u.id === id)[0];
      return user ? { id: user.id, email: user.email } : null;
    },
    async signInPassword(email, password) {
      const user = users[email];
      if (!user || !passwords[user.id] || passwords[user.id] !== password) {
        const err = new Error('That username or password didn’t work. Check them, or sign in with an email code instead.');
        err.wrongGuess = true;
        throw err;
      }
      return sessionFor(user);
    },
    async setPassword(token, password) {
      const id = tokens[token];
      if (!id) throw new Error('Your sign-in has run out. Sign in again.');
      passwords[id] = password;
    },
    async deleteUser(id) {
      Object.keys(users).forEach((e) => { if (users[e].id === id) delete users[e]; });
      Object.keys(tokens).forEach((t) => { if (tokens[t] === id) delete tokens[t]; });
    },
  };
}

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createSupabaseAuth } = await import(path.join(ROOT, 'auth-supabase.js'));

  let clock = Date.parse('2026-12-17T00:30:00Z'); // 6:30 PM in Chicago on Dec 16
  const now = () => new Date(clock);
  const store = createMemoryStore({ now: () => clock });
  const auth = fakeAuth();
  const handle = createHandler({ store, env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {}, auth });
  const post = async (body, client = '203.0.113.9') => handle({ method: 'POST', body: JSON.stringify(body), client });
  const get = async (params) => handle({ method: 'GET', params });
  const minutes = (m) => { clock += m * 60 * 1000; };
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  // A small league: four made-up players.
  for (const name of ['Avery Test', 'Blake Test', 'Casey Test', 'Drew Test']) {
    ok(!err(await post({ action: 'addPlayer', passcode: A, name })), 'add ' + name);
  }
  const players = await get({ action: 'getPlayers' });
  const id = (name) => players.filter((p) => p.Name === name)[0].PlayerId;
  const gameBody = (extra) => ({
    action: 'logGame', requestId: 'r' + Math.random().toString(36).slice(2, 10), date: now().toISOString(), format: 'Doubles',
    sideAPlayers: ['Avery Test', 'Blake Test'], sideBPlayers: ['Casey Test', 'Drew Test'], scoreA: 11, scoreB: 7, ...extra,
  });

  // 1. Sign in with an emailed code.
  ok(/valid email/.test(err(await post({ action: 'sendSignInCode', email: 'not-an-email' }))), 'bad email refused');
  ok((await post({ action: 'sendSignInCode', email: 'Avery@Example.com ' })).email === 'avery@example.com', 'email cleaned up');
  ok(/code from the email/.test(err(await post({ action: 'verifySignInCode', email: 'avery@example.com', code: 'abc' }))), 'non-number code refused');
  ok(/didn’t work/.test(err(await post({ action: 'verifySignInCode', email: 'avery@example.com', code: '000000' }))), 'wrong code refused');
  const avery = await post({ action: 'verifySignInCode', email: 'avery@example.com', code: auth.codeFor('avery@example.com') });
  ok(avery.session && avery.session.accessToken && avery.me && avery.me.player === null, 'signed in, not linked yet');
  const averyTok = avery.session.accessToken;

  // 2. Not linked yet: can't log a game or check in.
  ok(/isn’t linked/.test(err(await post(gameBody({ session: averyTok })))), 'unlinked player cannot log');
  ok(/isn’t linked/.test(err(await post({ action: 'checkIn', session: averyTok }))), 'unlinked player cannot check in');
  ok(/Incorrect passcode/.test(err(await post(gameBody({})))), 'no passcode and no session: same answer as before');

  // 3. Invites are admin only.
  ok(/passcode|admin/i.test(err(await post({ action: 'createInvite', passcode: S, playerId: id('Avery Test') }))), 'scorer cannot invite');
  ok(/passcode|admin/i.test(err(await post({ action: 'createInvite', session: averyTok, playerId: id('Avery Test') }))), 'player cannot invite');
  const inv = await post({ action: 'createInvite', passcode: A, playerId: id('Avery Test') });
  ok(/^[A-Z2-9]{10}$/.test(inv.code) && inv.player.Name === 'Avery Test' && inv.alreadyLinked === false, 'admin gets a 10-letter invite');
  ok(store.db.invites.every((i) => !JSON.stringify(i).includes(inv.code)), 'only a hash of the invite is stored');

  // 4. Claim it.
  const claim = await post({ action: 'claimPlayer', session: averyTok, code: inv.code.toLowerCase().replace(/(.{5})/, '$1-') });
  ok(claim.ok && claim.player.Name === 'Avery Test' && claim.me.player.Name === 'Avery Test', 'invite links the player (case and dashes ignored)');

  // 5. A used invite can't be used twice, even by someone else.
  await post({ action: 'sendSignInCode', email: 'blake@example.com' });
  const blake = await post({ action: 'verifySignInCode', email: 'blake@example.com', code: auth.codeFor('blake@example.com') });
  const blakeTok = blake.session.accessToken;
  ok(/already used/.test(err(await post({ action: 'claimPlayer', session: blakeTok, code: inv.code }))), 'used invite refused');

  // 6. Expired invite, newer invite voids the older one, already-linked rules.
  const old = await post({ action: 'createInvite', passcode: A, playerId: id('Blake Test') });
  const newer = await post({ action: 'createInvite', passcode: A, playerId: id('Blake Test') });
  ok(/doesn’t work/.test(err(await post({ action: 'claimPlayer', session: blakeTok, code: old.code }))), 'older invite stops working');
  minutes(8 * 24 * 60);
  ok(/expired/.test(err(await post({ action: 'claimPlayer', session: blakeTok, code: newer.code }))), 'invite expires after 7 days');
  const fresh = await post({ action: 'createInvite', passcode: A, playerId: id('Blake Test') });
  const blakeSigned = await post({ action: 'refreshSignIn', refreshToken: blake.session.refreshToken });
  const blakeTok2 = blakeSigned.session.accessToken;
  ok(/linked to another account/.test(err(await post({ action: 'claimPlayer', session: averyTok, code: (await post({ action: 'createInvite', passcode: A, playerId: id('Avery Test') })).code }))) === false, 'same account can reclaim own player');
  ok(/already linked to Avery Test/.test(err(await post({ action: 'claimPlayer', session: averyTok, code: fresh.code }))), 'one account, one player');
  ok((await post({ action: 'claimPlayer', session: blakeTok2, code: fresh.code })).player.Name === 'Blake Test', 'blake links with a fresh invite');
  const forAvery = await post({ action: 'createInvite', passcode: A, playerId: id('Avery Test') });
  ok(forAvery.alreadyLinked === true, 'admin is told the player already has an account');
  await post({ action: 'sendSignInCode', email: 'casey@example.com' });
  const casey = await post({ action: 'verifySignInCode', email: 'casey@example.com', code: auth.codeFor('casey@example.com') });
  const caseyErr = err(await post({ action: 'claimPlayer', session: casey.session.accessToken, code: forAvery.code }));
  ok(/Avery Test is already linked to another account/.test(caseyErr), 'cannot take a player linked to someone else: ' + caseyErr);

  // 7. Wrong invite codes count toward a 2-minute lock, apart from passcodes.
  for (let i = 0; i < 5; i++) await post({ action: 'claimPlayer', session: blakeTok2, code: 'WRONGCODE' + i }, '198.51.100.77');
  ok(/Too many wrong tries/.test(err(await post({ action: 'claimPlayer', session: blakeTok2, code: 'ANYTHINGXX' }, '198.51.100.77'))), 'guessing invites locks');
  ok(/Too many wrong tries/.test(err(await post({ action: 'verifySignInCode', email: 'blake@example.com', code: '123456' }, '198.51.100.77'))), 'and sign-in codes from the same address');
  ok(!/Too many/.test(err(await post({ action: 'verifyAdmin', passcode: A }, '198.51.100.77'))), 'passcodes are not locked by wrong codes');
  minutes(2.5);

  // 8. A player logs a game they played in, and only that.
  const t0 = await post({ action: 'whoAmI', session: averyTok });
  const averyNow = t0.error ? (await post({ action: 'refreshSignIn', refreshToken: avery.session.refreshToken })).session.accessToken : averyTok;
  const logged = await post(gameBody({ session: averyNow }));
  ok(logged.game && logged.game.GameId, 'player logs own game: ' + err(logged));
  ok(/only log games you played in/.test(err(await post(gameBody({ session: averyNow, sideAPlayers: ['Casey Test'], sideBPlayers: ['Drew Test'], format: 'Singles' })))), 'player cannot log others\' game');
  const same = gameBody({ session: averyNow });
  const first = await post(same);
  const again = await post(same);
  ok(first.game.GameId === again.game.GameId, 'a retried save is saved once');

  // 9. It counts right away; admin sees it under games added by players.
  const lb = await get({ action: 'getLeaderboard' });
  ok(lb.filter((p) => p.Name === 'Avery Test')[0].GamesPlayed === 2, 'games count right away');
  ok(/passcode|admin/i.test(err(await post({ action: 'getAccounts', passcode: S }))), 'scorer cannot list accounts');
  const acc = await post({ action: 'getAccounts', passcode: A });
  ok(acc.playerGames.length === 2 && acc.playerGames[0].AddedBy === 'Avery Test' && /Avery Test & Blake Test 11–7/.test(acc.playerGames[0].Summary), 'admin sees player games');
  ok(acc.linkedPlayerIds.length === 2, 'admin sees who has an account');

  // 10. Undo: own game, within 15 minutes; admin can always undo.
  ok(/only undo a game you added/.test(err(await post({ action: 'undoMyGame', session: blakeTok2, gameId: logged.game.GameId }))), 'cannot undo someone else\'s game');
  const undone = await post({ action: 'undoMyGame', session: averyNow, gameId: logged.game.GameId });
  ok(!undone.error && (await get({ action: 'getGames' })).every((g) => g.GameId !== logged.game.GameId), 'player undoes own game: ' + err(undone));
  minutes(16);
  const averyLater = (await post({ action: 'refreshSignIn', refreshToken: 'ref-' + averyNow })).session;
  ok(/more than 15 minutes/.test(err(await post({ action: 'undoMyGame', session: averyLater.accessToken, gameId: first.game.GameId }))), 'undo window is 15 minutes');
  ok(!err(await post({ action: 'deleteGame', passcode: A, gameId: first.game.GameId })), 'admin can still undo it');

  // 11. Passcodes still work exactly as before, with or without a sign-in sent along.
  const staff = await post(gameBody({ passcode: S, sideAPlayers: ['Casey Test'], sideBPlayers: ['Drew Test'], format: 'Singles' }));
  ok(staff.game && staff.game.GameId, 'scorer logs any game');
  ok(/Incorrect passcode/.test(err(await post(gameBody({ passcode: 'wrong', session: averyLater.accessToken })))), 'a wrong passcode is not rescued by a sign-in');
  ok((await post({ action: 'getAccounts', passcode: A })).playerGames.length === 0, 'staff games are not listed as player games');

  // 12. Check in for tonight (league day in Chicago), and out again.
  const tok = averyLater.accessToken;
  const ci = await post({ action: 'checkIn', session: tok });
  ok(ci.checkedIn === true && ci.day === '2026-12-24', 'checked in for the Chicago day, not the UTC day: ' + ci.day);
  ok(JSON.stringify((await get({ action: 'getCheckIns' })).names) === '["Avery Test"]', 'matchmaking sees the check-in');
  ok((await post({ action: 'whoAmI', session: tok })).checkedIn === true, 'account shows checked in');
  await post({ action: 'checkIn', session: tok, here: false });
  ok((await get({ action: 'getCheckIns' })).names.length === 0, 'check out removes it');
  await post({ action: 'checkIn', session: tok });
  minutes(24 * 60);
  ok((await get({ action: 'getCheckIns' })).names.length === 0, 'a new day starts empty');

  // 13. Name on the account.
  ok(/can’t be empty/.test(err(await post({ action: 'setMyName', session: tok, name: '   ' }))), 'empty name refused');
  ok((await post({ action: 'setMyName', session: tok, name: '  Ave   T ' })).displayName === 'Ave T', 'name saved');
  ok((await post({ action: 'whoAmI', session: tok })).displayName === 'Ave T', 'name shows on the account');
  ok((await get({ action: 'getPlayers' })).some((p) => p.Name === 'Avery Test'), 'league name unchanged');

  // 14. Bad or missing sign-ins.
  ok(/Sign in again|sign-in has run out/i.test(err(await post({ action: 'whoAmI', session: 'not-a-token' }))), 'bad token asks to sign in again');
  ok(/Sign in first/.test(err(await post({ action: 'whoAmI' }))), 'missing token asks to sign in');
  ok(/Sign in again|run out/.test(err(await post({ action: 'refreshSignIn', refreshToken: 'ref-nope' }))), 'bad refresh asks to sign in again');

  // 14b. Username and password (Phase 17c).
  const pw = 'made-up-pass-1';
  ok(/3 to 20/.test(err(await post({ action: 'setLogin', session: tok, username: 'a!', password: pw }))), 'bad username refused');
  ok(/at least 8/.test(err(await post({ action: 'setLogin', session: tok, username: 'avery', password: 'short' }))), 'short password refused');
  ok(/Sign in first/.test(err(await post({ action: 'setLogin', username: 'avery', password: pw }))), 'needs a sign-in to set a password');
  ok((await post({ action: 'setLogin', session: tok, username: ' Avery ', password: pw })).username === 'avery', 'username saved in lower case');
  ok((await post({ action: 'whoAmI', session: tok })).username === 'avery', 'account shows the username');
  ok(/taken/.test(err(await post({ action: 'setLogin', session: blakeTok2, username: 'AVERY', password: pw }))), 'someone else can’t take it');
  const byName = await post({ action: 'passwordSignIn', login: 'Avery', password: pw }, '198.51.100.20');
  ok(byName.session && byName.session.accessToken && byName.me.player && byName.me.player.Name === 'Avery Test', 'signs in with username and password');
  ok((await post({ action: 'passwordSignIn', login: 'avery@example.com', password: pw }, '198.51.100.20')).session, 'or with email and password');
  const wrongPw = err(await post({ action: 'passwordSignIn', login: 'avery', password: 'nope-nope-nope' }, '198.51.100.20'));
  const noSuch = err(await post({ action: 'passwordSignIn', login: 'nobody-here', password: pw }, '198.51.100.20'));
  ok(/didn’t work/.test(wrongPw) && wrongPw === noSuch, 'unknown username and wrong password read the same');
  ok(/Enter your password/.test(err(await post({ action: 'passwordSignIn', login: 'avery' }, '198.51.100.20'))), 'missing password asked for');
  for (let i = 0; i < 3; i += 1) await post({ action: 'passwordSignIn', login: 'avery', password: 'wrong-' + i }, '198.51.100.20');
  ok(/Too many wrong tries/.test(err(await post({ action: 'passwordSignIn', login: 'avery', password: pw }, '198.51.100.20'))), 'guessing passwords locks');
  ok((await post({ action: 'passwordSignIn', login: 'avery', password: pw }, '198.51.100.21')).session, 'another address is not locked');
  ok((await post({ action: 'setLogin', session: tok, username: 'avery', password: 'made-up-pass-2' })).ok, 'password changed');
  ok(/didn’t work/.test(err(await post({ action: 'passwordSignIn', login: 'avery', password: pw }, '198.51.100.22'))), 'old password stops working');
  ok((await post({ action: 'passwordSignIn', login: 'avery', password: 'made-up-pass-2' }, '198.51.100.22')).session, 'new password works');
  ok((await post({ action: 'setLogin', session: tok, username: 'ave.t', password: 'made-up-pass-2' })).username === 'ave.t', 'username can change');
  ok(/didn’t work/.test(err(await post({ action: 'passwordSignIn', login: 'avery', password: 'made-up-pass-2' }, '198.51.100.23'))), 'old username is free again');

  // 15. Delete my account: the sign-in goes, the games stay.
  const before = (await get({ action: 'getGames' })).length;
  ok((await post({ action: 'deleteMyAccount', session: tok })).deleted === true, 'account deleted');
  ok(!auth.users['avery@example.com'], 'sign-in removed');
  ok((await get({ action: 'getGames' })).length === before, 'games stay');
  ok(!(await post({ action: 'getAccounts', passcode: A })).linkedPlayerIds.includes(id('Avery Test')), 'player unlinked');
  ok(/didn’t work/.test(err(await post({ action: 'passwordSignIn', login: 'ave.t', password: 'made-up-pass-2' }, '198.51.100.24'))), 'deleted account’s username is gone');

  // 16. Admin unlink.
  ok(!err(await post({ action: 'unlinkPlayer', passcode: A, playerId: id('Blake Test') })), 'admin unlinks');
  ok((await post({ action: 'whoAmI', session: blakeTok2 })).player === null, 'unlinked player sees no player');

  // 17. Without auth configured, sign-in says so; everything else works.
  const noAuth = createHandler({ store, env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {} });
  ok(/isn’t turned on/.test(err(await noAuth({ method: 'POST', body: JSON.stringify({ action: 'sendSignInCode', email: 'x@example.com' }) }))), 'no auth: clear message');
  ok((await noAuth({ method: 'GET', params: { action: 'signInStatus' } })).available === false, 'no auth: the site keeps sign-in hidden');
  ok((await get({ action: 'signInStatus' })).available === true, 'with auth: the site shows sign-in');
  ok((await get({ action: 'signInStatus' })).passwords === true && (await noAuth({ method: 'GET', params: { action: 'signInStatus' } })).passwords === false, 'passwords show only where the backend has them');

  // 18. auth-supabase.js: the calls it makes and the messages it gives.
  const calls = [];
  let reply = { status: 200, body: {} };
  const fetchFake = async (url, opts) => {
    calls.push({ url, opts });
    return { status: reply.status, ok: reply.status >= 200 && reply.status < 300, json: async () => reply.body };
  };
  const real = createSupabaseAuth({ url: 'https://example.supabase.co/', anonKey: 'anon-test-key', serviceKey: 'sb_secret_test', fetch: fetchFake });
  await real.sendCode('a@example.com');
  ok(calls[0].url === 'https://example.supabase.co/auth/v1/otp' && calls[0].opts.headers.apikey === 'anon-test-key' && !calls[0].opts.headers.Authorization, 'sendCode posts to /otp with the public key only');
  ok(JSON.parse(calls[0].opts.body).create_user === true, 'new emails get an account');
  reply = { status: 429, body: { error_code: 'over_email_send_rate_limit' } };
  await assert.rejects(real.sendCode('a@example.com'), /Too many sign-in emails/); checks += 1;
  reply = { status: 403, body: { error_code: 'otp_expired' } };
  await assert.rejects(real.verifyCode('a@example.com', '123456'), (e) => e.wrongGuess === true && /didn’t work/.test(e.message)); checks += 1;
  reply = { status: 200, body: { access_token: 'at', refresh_token: 'rt', expires_at: 2000000000, user: { id: 'u1', email: 'a@example.com' } } };
  const sess = await real.verifyCode('a@example.com', '123456');
  ok(sess.accessToken === 'at' && sess.user.id === 'u1' && JSON.parse(calls[calls.length - 1].opts.body).type === 'email', 'verify returns a session');
  reply = { status: 200, body: { id: 'u1', email: 'a@example.com' } };
  await real.getUser('at');
  ok(calls[calls.length - 1].opts.headers.Authorization === 'Bearer at' && calls[calls.length - 1].opts.method === 'GET', 'getUser sends the player token');
  reply = { status: 401, body: {} };
  ok((await real.getUser('bad')) === null, 'expired token is no user');
  reply = { status: 200, body: {} };
  await real.deleteUser('u1');
  const del = calls[calls.length - 1];
  ok(del.opts.method === 'DELETE' && /admin\/users\/u1$/.test(del.url) && del.opts.headers.apikey === 'sb_secret_test' && !del.opts.headers.Authorization, 'new secret keys go in apikey only');
  reply = { status: 500, body: { error_code: 'unexpected_failure' } };
  await assert.rejects(real.sendCode('a@example.com'), /couldn’t send the email/); checks += 1;
  reply = { status: 200, body: { access_token: 'at2', refresh_token: 'rt2', expires_in: 3600, user: { id: 'u1', email: 'a@example.com' } } };
  ok((await real.signInPassword('a@example.com', 'pw-test-only')).accessToken === 'at2', 'password sign-in returns a session');
  ok(/\/token\?grant_type=password$/.test(calls[calls.length - 1].url) && JSON.parse(calls[calls.length - 1].opts.body).password === 'pw-test-only', 'posts to the password grant');
  reply = { status: 400, body: { error_code: 'invalid_credentials' } };
  await assert.rejects(real.signInPassword('a@example.com', 'x'), (e) => e.wrongGuess === true && /didn’t work/.test(e.message)); checks += 1;
  reply = { status: 200, body: { id: 'u1' } };
  await real.setPassword('at', 'pw-test-only');
  ok(calls[calls.length - 1].opts.method === 'PUT' && /\/user$/.test(calls[calls.length - 1].url) && calls[calls.length - 1].opts.headers.Authorization === 'Bearer at', 'setPassword updates the player’s own account');
  reply = { status: 422, body: { error_code: 'weak_password' } };
  await assert.rejects(real.setPassword('at', 'password'), /stronger password/); checks += 1;
  reply = { status: 200, body: {} };
  const legacy = createSupabaseAuth({ url: 'https://example.supabase.co', anonKey: 'anon', serviceKey: 'eyJtest', fetch: fetchFake });
  await legacy.deleteUser('u2');
  ok(calls[calls.length - 1].opts.headers.Authorization === 'Bearer eyJtest', 'legacy service keys also go in Authorization');

  console.log(`PASS auth-backend: ${checks} checks`);
})().catch((e) => {
  console.log('FAIL auth-backend: ' + e.message);
  process.exitCode = 1;
});
