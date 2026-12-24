// Phase 17: player sign-in, end to end on two phones.
// The admin makes an invite on Players; the player opens it, signs in with an
// emailed code, is linked, checks in, logs a game they played in and undoes it.
// The backend is the real league handler on the in-memory store, with a fake
// Supabase Auth (no email is sent). Names, emails and codes are made up.
const path = require('path');
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

// Screenshots of the sign-in steps for a pull request preview: SHOTS_DIR=<folder>.
const SHOTS_DIR = process.env.SHOTS_DIR || '';
async function shot(page, name) {
  if (!SHOTS_DIR) return;
  require('fs').mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, 'signin-' + name + '.png') });
}

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';

function fakeAuth() {
  const users = {};
  const codes = {};
  const tokens = {};
  const passwords = {}; // user id -> made-up password
  let n = 0;
  let sent = 0;
  const sessionFor = (u) => {
    const t = 'tok' + (n += 1);
    tokens[t] = u.id;
    return { accessToken: t, refreshToken: 'ref-' + t, expiresAt: Math.floor(Date.now() / 1000) + 3600, user: { id: u.id, email: u.email } };
  };
  return {
    users,
    codeFor: (email) => codes[email],
    sentCount: () => sent,
    async sendCode(email) {
      sent += 1;
      if (!users[email]) users[email] = { id: '00000000-0000-4000-8000-00000000000' + (Object.keys(users).length + 1), email };
      codes[email] = String(246800 + Object.keys(users).length);
    },
    async verifyCode(email, code) {
      if (codes[email] !== code) { const e = new Error('That code didn’t work or has expired.'); e.wrongGuess = true; throw e; }
      delete codes[email];
      return sessionFor(users[email]);
    },
    async refresh(r) {
      const id = tokens[String(r).replace(/^ref-/, '')];
      if (!id) throw new Error('Your sign-in has run out. Sign in again.');
      return sessionFor(Object.values(users).filter((u) => u.id === id)[0]);
    },
    async getUser(t) {
      const u = Object.values(users).filter((x) => x.id === tokens[t])[0];
      return u ? { id: u.id, email: u.email } : null;
    },
    async signInPassword(email, password) {
      const u = users[email];
      if (!u || passwords[u.id] !== password) { const e = new Error('That username or password didn’t work. Check them, or sign in with an email code instead.'); e.wrongGuess = true; throw e; }
      return sessionFor(u);
    },
    async setPassword(t, password) {
      if (!tokens[t]) throw new Error('Your sign-in has run out. Sign in again.');
      passwords[tokens[t]] = password;
    },
    async deleteUser(id) { Object.keys(users).forEach((e) => { if (users[e].id === id) delete users[e]; }); },
  };
}

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const store = createMemoryStore({});
  const auth = fakeAuth();
  const handle = createHandler({ store, env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, auth, sleep: async () => {} });
  for (const name of ['Avery Test', 'Blake Test', 'Casey Test', 'Drew Test']) {
    await handle({ method: 'POST', body: JSON.stringify({ action: 'addPlayer', passcode: A, name }), client: 'node' });
  }

  const browser = await launch();
  const routeBackend = async (ctx) => {
    await ctx.route('https://mock.backend/**', async (route) => {
      const req = route.request();
      const res = req.method() === 'GET'
        ? await handle({ method: 'GET', params: Object.fromEntries(new URL(req.url()).searchParams.entries()) })
        : await handle({ method: 'POST', body: req.postData() || '{}', client: 'phone' });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(res) });
    });
    await ctx.addInitScript(() => localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'));
  };
  const out = {};
  const errors = [];

  // Admin's phone: make an invite for Avery.
  const adminCtx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeBackend(adminCtx);
  await adminCtx.addInitScript((pc) => { localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', pc); localStorage.setItem('pickleballAdminRole:https://mock.backend/exec', 'admin'); }, A);
  const admin = await adminCtx.newPage();
  admin.on('pageerror', (e) => errors.push('admin: ' + e.message));
  admin.on('dialog', (d) => d.accept());
  await admin.goto('http://localhost:8765/players.html');
  const averyRow = admin.locator('#active-body tr', { hasText: 'Avery Test' });
  await averyRow.locator('button', { hasText: 'Invite' }).click();
  await admin.waitForSelector('#invite-link');
  const link = await admin.inputValue('#invite-link');
  out.inviteLink = link;
  out.inviteTitle = (await admin.textContent('#invite-box h2')).trim();

  // Player's phone: open the invite, sign in with the code, get linked.
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeBackend(phoneCtx);
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', (e) => errors.push('phone: ' + e.message));
  phone.on('dialog', (d) => d.accept());
  await phone.goto(link);
  await phone.waitForSelector('#email-step', { state: 'visible' });
  out.claimNote = await phone.isVisible('#claim-note');
  out.claimLeftUrl = !/claim=/.test(phone.url());
  await phone.waitForSelector('#account-btn', { state: 'visible' }); // the backend says sign-in is on
  out.headerButton = (await phone.textContent('#account-btn')).trim();
  await phone.fill('#signin-email', 'avery@example.com');
  await shot(phone, '1-email');
  await phone.click('#send-code-btn');
  await phone.waitForSelector('#code-step', { state: 'visible' });
  await shot(phone, '2-code');
  await phone.fill('#signin-code', '000000');
  await phone.click('#verify-code-btn');
  await phone.waitForFunction(() => /didn’t work/.test(document.getElementById('signin-status').textContent));
  out.wrongCode = (await phone.textContent('#signin-status')).trim();
  await phone.fill('#signin-code', auth.codeFor('avery@example.com'));
  await phone.click('#verify-code-btn');
  await phone.waitForSelector('#account-step', { state: 'visible' });
  await phone.waitForFunction(() => /Linked to/.test(document.getElementById('account-player').textContent));
  out.linked = (await phone.textContent('#account-player')).trim();
  out.status = (await phone.textContent('#signin-status')).trim();
  out.headerAfter = (await phone.textContent('#account-btn')).trim();
  await shot(phone, '3-signed-in');

  // Check in for tonight.
  await phone.click('#checkin-btn');
  await phone.waitForFunction(() => /Check me out/.test(document.getElementById('checkin-btn').textContent));
  out.checkIns = (await handle({ method: 'GET', params: { action: 'getCheckIns' } })).names;

  // Log Game: the form shows (no passcode), only for games they played in.
  await phone.goto('http://localhost:8765/log-game.html');
  await phone.waitForSelector('#player-grid .player-chip');
  out.formShown = await phone.isVisible('#log-game-form');
  out.lockedCardHidden = !(await phone.isVisible('.admin-required-card'));
  out.logTab = await phone.isVisible('nav.tab-bar a[href="log-game.html"]');
  out.liveTabHidden = !(await phone.isVisible('nav.tab-bar a[href="live-game.html"]'));
  await phone.click('#format-toggle button[data-format="Singles"]');
  for (const n of ['Casey Test', 'Drew Test']) await phone.click(`.player-chip[data-player="${n}"]`);
  await phone.fill('#scoreA', '11'); await phone.fill('#scoreB', '5');
  await phone.click('#submit-btn');
  await phone.waitForFunction(() => /played in/.test(document.getElementById('status').textContent));
  out.notInGame = (await phone.textContent('#status')).trim();
  for (const n of ['Drew Test', 'Avery Test']) await phone.click(`.player-chip[data-player="${n}"]`);
  await phone.click('#submit-btn');
  await phone.waitForSelector('#post-game-panel', { state: 'visible', timeout: 10000 });
  const accounts = await handle({ method: 'POST', body: JSON.stringify({ action: 'getAccounts', passcode: A }), client: 'node' });
  out.addedByPlayer = accounts.playerGames.map((g) => g.AddedBy + ': ' + g.Summary);
  await phone.click('#undo-game-btn');
  await phone.waitForFunction(() => /undone/.test(document.getElementById('status').textContent));
  out.afterUndo = (await handle({ method: 'POST', body: JSON.stringify({ action: 'getAccounts', passcode: A }), client: 'node' })).playerGames.length;

  // Admin's Players page now marks Avery as having an account.
  await admin.reload();
  await admin.waitForSelector('#active-body tr');
  out.badge = await admin.locator('#active-body tr', { hasText: 'Avery Test' }).locator('.linked-badge').count();

  // Sign out on the phone: Log Game is locked again.
  await phone.goto('http://localhost:8765/signin.html');
  await phone.waitForSelector('#account-step', { state: 'visible' });
  // Set a username and password, then sign out.
  await phone.fill('#login-username', 'Avery.T');
  await phone.fill('#login-password', 'made-up-pass-1');
  await shot(phone, '4-set-password');
  await phone.click('#save-login-btn');
  await phone.waitForFunction(() => /sign in as avery\.t/.test(document.getElementById('signin-status').textContent));
  out.loginSaved = (await phone.textContent('#signin-status')).trim();
  await phone.click('#sign-out-btn');
  await phone.goto('http://localhost:8765/log-game.html');
  await phone.waitForSelector('.admin-required-card', { state: 'visible' });
  out.lockedAfterSignOut = !(await phone.isVisible('#log-game-form'));

  // Sign back in with the username and password: no email needed.
  await phone.goto('http://localhost:8765/signin.html');
  await phone.waitForSelector('#password-card', { state: 'visible' }); // the backend says passwords are on
  await phone.fill('#signin-login', 'avery.t');
  await phone.fill('#signin-password', 'wrong-pass-123');
  await phone.click('#password-signin-btn');
  await phone.waitForFunction(() => /didn’t work/.test(document.getElementById('signin-status').textContent));
  out.wrongPassword = (await phone.textContent('#signin-status')).trim();
  await phone.fill('#signin-password', 'made-up-pass-1');
  await shot(phone, '5-password-signin');
  const sentBefore = auth.sentCount();
  await phone.click('#password-signin-btn');
  await phone.waitForSelector('#account-step', { state: 'visible' });
  await phone.waitForFunction(() => /Linked to/.test(document.getElementById('account-player').textContent));
  out.passwordLinked = (await phone.textContent('#account-player')).trim();
  out.noEmailSent = auth.sentCount() === sentBefore;
  out.errors = errors;
  if (process.env.SHOTS) await phone.screenshot({ path: 'signin.png' });
  await browser.close();

  verify('signin', out, {
    inviteLink: (v) => /^http:\/\/localhost:8765\/signin\.html\?claim=[A-Z2-9]{10}&league=freightwise&api=https%3A%2F%2Fmock\.backend%2Fexec$/.test(v),
    inviteTitle: 'Invite for Avery Test',
    claimNote: true,
    claimLeftUrl: true,
    headerButton: 'Sign in',
    wrongCode: /didn’t work/,
    linked: /Linked to Avery Test/,
    status: /You’re linked to Avery Test/,
    headerAfter: 'Avery',
    checkIns: ['Avery Test'],
    formShown: true,
    lockedCardHidden: true,
    logTab: true,
    liveTabHidden: true,
    notInGame: /only log games you played in/,
    addedByPlayer: ['Avery Test: Casey Test 11–5 Avery Test'], // Avery swapped in for Drew on side B
    afterUndo: 0,
    badge: 1,
    lockedAfterSignOut: true,
    loginSaved: /sign in as avery\.t/,
    wrongPassword: /didn’t work/,
    passwordLinked: /Linked to Avery Test/,
    noEmailSent: true,
    errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
