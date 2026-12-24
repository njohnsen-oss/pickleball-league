// Phase 18d: the Notifications section in Settings shows the right thing for
// each phone: add-to-home-screen first on iPhone in Safari, "not turned on"
// until the league has its keys, the choices and Turn on button once it does,
// and nothing inside the native apps. Phase 22: "on" is per league, the saved
// choices come back, polls are a choice, Free leagues don't offer live games,
// and an address made with other keys is swapped for a new one. Players find
// it from a Leaderboard card and a button on Leagues.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
// A made-up public key (65 bytes, base64url): only its shape matters here.
const FAKE_KEY = 'B' + 'A'.repeat(86);

// A phone that hasn't been asked yet. (Headless Chrome reports "denied".)
async function permission(ctx, state) {
  await ctx.addInitScript((st) => {
    if (window.Notification) Object.defineProperty(Notification, 'permission', { get: () => st, configurable: true });
  }, state);
}

async function withKey(ctx) {
  await permission(ctx, 'default');
  await ctx.route('https://mock.backend/**', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'GET' && url.searchParams.get('action') === 'pushKey') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ publicKey: FAKE_KEY, kinds: ['live', 'results'] }) });
    }
    return route.fallback();
  });
}

async function sectionText(browser, device, setup) {
  const ctx = await browser.newContext({ ...devices[device] });
  await routeFakeBackend(ctx);
  if (setup) await setup(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(B + 'settings.html');
  await page.waitForFunction(() => {
    const s = document.getElementById('push-section');
    return s && (s.hidden || document.getElementById('push-body').dataset.state);
  }, null, { timeout: 8000 }).catch(() => {});
  const out = await page.evaluate(() => ({
    hidden: document.getElementById('push-section').hidden,
    state: document.getElementById('push-body').dataset.state || '',
    text: document.getElementById('push-body').textContent.replace(/\s+/g, ' ').trim(),
    choices: Array.from(document.querySelectorAll('#push-body input[name="push-kind"]')).map((i) => i.value + (i.checked ? '*' : '')),
    button: (document.querySelector('#push-on, #push-off') || {}).textContent || '',
  }));
  await ctx.close();
  return { ...out, errors };
}

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];

  const notSetUp = await sectionText(browser, 'Pixel 7');
  check(R, 'no league keys: says not turned on', notSetUp.state === 'not-set-up' && /aren’t turned on/.test(notSetUp.text), notSetUp);

  const android = await sectionText(browser, 'Pixel 7', withKey);
  check(R, 'Android with keys: choices and Turn on', android.state === 'off' && android.choices.join() === 'polls*,live*,results*,recaps*' && android.button === 'Turn on notifications', android);

  const blocked = await sectionText(browser, 'Pixel 7', async (ctx) => { await withKey(ctx); await permission(ctx, 'denied'); });
  check(R, 'notifications blocked on the device: says where to allow them', blocked.state === 'blocked' && /blocked/.test(blocked.text), blocked);

  const safari = await sectionText(browser, 'iPhone 13', withKey);
  check(R, 'iPhone in Safari: add to Home Screen first', safari.state === 'install-first' && /Home Screen/.test(safari.text), safari);

  const installed = await sectionText(browser, 'iPhone 13', async (ctx) => {
    await withKey(ctx);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  });
  check(R, 'iPhone home-screen app: can turn on', installed.state === 'off' && installed.button === 'Turn on notifications', installed);

  const nativeApp = await (async () => {
    const ua = devices['Pixel 7'].userAgent + ' PickleballersApp/1.0';
    const ctx = await browser.newContext({ ...devices['Pixel 7'], userAgent: ua });
    await routeFakeBackend(ctx); await withKey(ctx);
    const page = await ctx.newPage();
    await page.goto(B + 'settings.html'); await page.waitForTimeout(1000);
    const hidden = await page.evaluate(() => document.getElementById('push-section').hidden);
    await ctx.close();
    return hidden;
  })();
  check(R, 'native Android app: section hidden', nativeApp);

  // Phase 22: turning on, off and changing, with a made-up push service.
  const OTHER_KEY = 'B' + 'Q'.repeat(86);
  async function phone({ made = null, saved = null, free = false, start = '' } = {}) {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] });
    await routeFakeBackend(ctx);
    await withKey(ctx);
    const league = { kinds: saved, posts: [], down: false };
    await ctx.route('https://mock.backend/**', (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fallback();
      const post = JSON.parse(req.postData() || '{}');
      const answer = (o) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
      if (post.action === 'leagueInfo') return answer({ slug: 'x', name: 'X', plan: free ? 'free' : 'club', features: { liveScoring: !free, recaps: !free } });
      if (!/^push(Status|Subscribe|Unsubscribe)$/.test(post.action)) return route.fallback();
      if (league.down) return route.abort();
      league.posts.push(post);
      if (post.action === 'pushStatus') return answer({ kinds: post.endpoint === 'https://web.push.apple.com/old' || made ? league.kinds : null });
      if (post.action === 'pushSubscribe') { league.kinds = post.kinds; return answer({ ok: true, kinds: post.kinds }); }
      league.kinds = null;
      return answer({ ok: true });
    });
    await ctx.addInitScript(({ madeWith }) => {
      const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0));
      window.__push = { dropped: 0, made: 0 };
      const address = (endpoint, key) => ({
        endpoint, options: { applicationServerKey: key.buffer }, toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => { window.__push.dropped += 1; sub = null; return true; },
      });
      let sub = madeWith ? address('https://web.push.apple.com/old', bytes(madeWith)) : null;
      const pushManager = {
        getSubscription: async () => sub,
        subscribe: async (o) => { window.__push.made += 1; sub = address('https://web.push.apple.com/new', new Uint8Array(o.applicationServerKey)); return sub; },
      };
      Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { get: () => Promise.resolve({ pushManager }) });
      Notification.requestPermission = async () => 'granted';
    }, { madeWith: made });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const open = async () => {
      await page.goto(B + 'settings.html');
      await page.waitForFunction(() => document.getElementById('push-body').dataset.state, null, { timeout: 8000 });
    };
    const now = () => page.evaluate(() => ({
      state: document.getElementById('push-body').dataset.state,
      ticked: Array.from(document.querySelectorAll('#push-body input:checked')).filter((i) => i.offsetParent).map((i) => i.value).join(),
      offered: Array.from(document.querySelectorAll('#push-body input')).filter((i) => i.offsetParent).map((i) => i.value).join(),
      status: (document.getElementById('push-status') || {}).textContent || '',
      push: window.__push,
    }));
    const said = (re) => page.waitForFunction((src) => new RegExp(src).test((document.getElementById('push-status') || {}).textContent || ''), re.source, { timeout: 8000 });
    if (start) await page.goto(B + start); else await open();
    return { ctx, page, league, open, now, said };
  }

  const fresh = await phone();
  await fresh.page.uncheck('input[value="live"]');
  await fresh.page.click('#push-on');
  await fresh.said(/are on/);
  const on = await fresh.now();
  const sentOn = fresh.league.posts.filter((p) => p.action === 'pushSubscribe')[0];
  check(R, 'turning on sends the choices, polls included', on.state === 'on' && sentOn.kinds.join() === 'polls,results,recaps' && sentOn.pollsChoice === true && sentOn.recapsChoice === true, { on, sentOn });
  await fresh.page.click('#push-off');
  await fresh.said(/are off/);
  const off = await fresh.now();
  check(R, 'turning off: this league forgets the phone, the phone keeps its address for other leagues', off.state === 'off' && fresh.league.kinds === null && off.push.dropped === 0, off);
  await fresh.ctx.close();

  const back = await phone({ made: FAKE_KEY, saved: ['results'] });
  const returned = await back.now();
  check(R, 'coming back shows the saved choices', returned.state === 'on' && returned.ticked === 'results', returned);
  await back.ctx.close();

  const otherLeague = await phone({ made: FAKE_KEY, saved: null });
  const elsewhere = await otherLeague.now();
  check(R, 'on in another league only: this one says off', elsewhere.state === 'off', elsewhere);
  otherLeague.league.down = true;
  await otherLeague.open();
  const cut = await otherLeague.now();
  check(R, 'league not answering: says so, not "off"', cut.state === 'unreachable', cut);
  await otherLeague.ctx.close();

  const swapped = await phone({ made: OTHER_KEY, saved: ['polls', 'live', 'results'] });
  const before = await swapped.now();
  await swapped.page.click('#push-on');
  await swapped.said(/are on/);
  const after = await swapped.now();
  check(R, 'address made with other keys: off, then swapped for a new one', before.state === 'off' && after.state === 'on' && after.push.dropped === 1 && after.push.made === 1, { before, after });
  await swapped.ctx.close();

  const freeLeague = await phone({ free: true });
  await freeLeague.page.waitForFunction(() => document.body.classList.contains('lacks-live'), null, { timeout: 8000 });
  const free = await freeLeague.now();
  await freeLeague.page.click('#push-on');
  await freeLeague.said(/are on/);
  const freeSent = freeLeague.league.posts.filter((p) => p.action === 'pushSubscribe')[0];
  check(R, 'Free league: no live games or recaps choice', free.offered === 'polls,results' && freeSent.kinds.join() === 'polls,results' && !freeSent.recapsChoice, { free, freeSent });
  await freeLeague.ctx.close();

  // The Leaderboard's "Get notified" card: for phones that can turn it on.
  const card = (page) => page.evaluate(() => {
    const el = document.getElementById('notify-card');
    return { shown: !el.hidden && el.offsetParent !== null, text: el.textContent.replace(/\s+/g, ' ').trim() };
  });
  const board = await phone({ start: 'index.html' });
  await board.page.waitForSelector('#notify-on', { timeout: 8000 });
  const offer = await card(board.page);
  if (process.env.SHOTS_DIR) await board.page.screenshot({ path: require('path').join(__dirname, '..', process.env.SHOTS_DIR, 'notify-card.png') }).catch(() => {});
  await board.page.click('#notify-on');
  await board.page.waitForFunction(() => /are on/.test(document.getElementById('notify-card').textContent), null, { timeout: 8000 });
  const boardSent = board.league.posts.filter((p) => p.action === 'pushSubscribe')[0];
  check(R, 'Leaderboard card turns every kind on', offer.shown && /polls, live games, new results and recaps/.test(offer.text) && boardSent.kinds.join() === 'polls,live,results,recaps', { offer, boardSent });
  await board.ctx.close();

  const later = await phone({ start: 'index.html' });
  await later.page.waitForSelector('#notify-later', { timeout: 8000 });
  await later.page.click('#notify-later');
  const gone = await card(later.page);
  await later.page.goto(B + 'index.html');
  await later.page.waitForSelector('.podium-spot'); await later.page.waitForTimeout(800);
  const still = await card(later.page);
  check(R, 'Not now hides the card, also next time', !gone.shown && !still.shown, { gone, still });
  await later.ctx.close();

  const already = await phone({ made: FAKE_KEY, saved: ['polls'], start: 'index.html' });
  await already.page.waitForSelector('.podium-spot'); await already.page.waitForTimeout(800);
  check(R, 'no card when notifications are on', !(await card(already.page)).shown);
  await already.ctx.close();

  const noKeys = await browser.newContext({ ...devices['Pixel 7'] });
  await routeFakeBackend(noKeys); await permission(noKeys, 'default');
  const plainBoard = await noKeys.newPage();
  await plainBoard.goto(B + 'index.html');
  await plainBoard.waitForSelector('.podium-spot'); await plainBoard.waitForTimeout(800);
  check(R, 'no card until the league has its keys', !(await card(plainBoard)).shown);

  // Everyone, not only admins, gets to the Notifications section from Leagues.
  await plainBoard.goto(B + 'leagues.html');
  await plainBoard.waitForSelector('#notices-link', { timeout: 8000 });
  await plainBoard.click('#notices-link');
  await plainBoard.waitForFunction(() => { const b = document.getElementById('push-body'); return b && b.dataset.state; }, null, { timeout: 8000 });
  check(R, 'Leagues has a Notifications button for everyone', /settings\.html/.test(plainBoard.url()), plainBoard.url());

  // Data source > Save opens Settings again on the new address.
  await noKeys.route('https://example.test/**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(new URL(route.request().url()).searchParams.get('action') === 'getSetupStatus' ? { ok: true, playerCount: 4, gameCount: 9 } : { error: 'Unknown action: x' }) }));
  await plainBoard.fill('#api-url', 'https://example.test/league');
  await Promise.all([plainBoard.waitForEvent('load', { timeout: 10000 }), plainBoard.click('#save-api-btn')]);
  const source = await plainBoard.evaluate(() => APPS_SCRIPT_URL).catch((e) => e.message);
  check(R, 'saving a data source switches the page to it', source === 'https://example.test/league', source);
  await noKeys.close();

  // The key page: one copy holds both keys as a matching pair, and the
  // private one never shows on screen.
  const keyCtx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const keyPage = await keyCtx.newPage();
  keyPage.on('pageerror', (e) => errors.push(e.message));
  await keyPage.goto(B + 'tools/push-keys.html');
  await keyPage.click('#make');
  await keyPage.waitForFunction(() => !document.getElementById('copy').disabled);
  await keyPage.click('#copy');
  await keyPage.waitForFunction(() => /^Copied/.test(document.getElementById('status').textContent));
  const keyInfo = await keyPage.evaluate(async () => {
    const lines = (await navigator.clipboard.readText()).trim().split('\n').map((l) => l.split('='));
    const bytes = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const b64 = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const pub = bytes(lines[0][1]);
    const jwk = { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)) };
    const priv = await crypto.subtle.importKey('jwk', { ...jwk, d: lines[1][1] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const check = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const alg = { name: 'ECDSA', hash: 'SHA-256' };
    const works = await crypto.subtle.verify(alg, check, await crypto.subtle.sign(alg, priv, new Uint8Array([1])), new Uint8Array([1]));
    return { names: lines.map((l) => l[0]).join(), works, shown: document.documentElement.outerHTML.includes(lines[1][1]) };
  });
  check(R, 'key page: one copy, both keys, a working pair, never on screen', keyInfo.names === 'VAPID_PUBLIC_KEY,VAPID_PRIVATE_KEY' && keyInfo.works && !keyInfo.shown, keyInfo);
  await keyCtx.close();

  [notSetUp, android, blocked, safari, installed].forEach((r) => errors.push(...r.errors));
  await browser.close();
  report('push-settings', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
