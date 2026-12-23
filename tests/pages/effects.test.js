// Phase 23: the 3D neon ball and the live effects (js/ball-fx.js).
//   - The TV's waiting ball bounces and turns; a game start flies the ball
//     across while the board lands behind it.
//   - Point, side out and fault each play, finish in about a second, and leave
//     nothing behind. None of them can be tapped or sits on top of a score.
//   - With reduced motion nothing plays and the score still changes.
//   - On the real scorer an effect never delays a tap, never moves the Point
//     and Fault buttons, and an effect that breaks can't break scoring.
//   - Pictures of an effect frozen halfway show the ball and a clear score.
//   - The try-out (?try=1) stores nothing and sends nothing.
// Screenshots: SHOTS_DIR=<folder> (or SHOTS=1) saves each effect mid-flight.
const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const B = 'http://localhost:8765/';
const SHOTS_DIR = process.env.SHOTS_DIR || (process.env.SHOTS === '1' ? 'effects-shots' : '');
const R = [];
const check = (name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const players = [['p8', 'Nate Jordan', 1122], ['p11', 'Sam Price', 1120], ['p2', 'Jody Jarvis', 1018], ['p4', 'Max Arden', 873]].map(([PlayerId, Name, Elo]) => ({ PlayerId, Name, Elo, Archived: false }));

async function open(browser, options, file, { reduced = false } = {}) {
  const ctx = await browser.newContext({ ...options, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const calls = [];
  await ctx.route('https://mock.backend/**', (r) => {
    const req = r.request(); const a = new URL(req.url()).searchParams.get('action');
    calls.push(req.method() + ' ' + (a || JSON.parse(req.postData() || '{}').action));
    r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(req.method() === 'POST' ? { ok: true, version: 'v' + calls.length } : a === 'getLogGameData' ? { players, games: [] } : a === 'getLeagueName' ? { name: 'Test League' } : {}) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(file + ': ' + e.message));
  await page.goto(B + 'manifest.json'); // same site, no app code: point it at the fake backend first
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode', 'mock-only'); });
  await page.goto(B + file);
  return { ctx, page, calls };
}
const errors = [];
const press = (page, what) => page.evaluate((w) => document.querySelector(`.try-panel [data-try="${w}"]`).click(), what);
const fxCount = (page) => page.evaluate(() => document.querySelectorAll('.fx').length);

// Presses a try-out button and, the moment `sel` shows up, reads everything in
// one go inside the page: a slow test machine can't miss a short effect.
const play = (page, what, sel, s) => page.evaluate(async ([w, q, scr]) => {
  if (w) document.querySelector(`.try-panel [data-try="${w}"]`).click();
  const t0 = performance.now();
  while (!document.querySelector(q) && performance.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 4));
  const score = document.querySelector(scr.score); const b = score.getBoundingClientRect();
  const z = (n) => Number(getComputedStyle(n).zIndex) || 0;
  const burst = document.querySelector('.fx-burst');
  const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return {
    seen: document.querySelectorAll(q).length,
    ms: Math.max(0, ...[...fxLive.anims].map((a) => a.effect.getComputedTiming().endTime)), // the longest one-off effect
    hitsFx: Boolean(hit && hit.closest('.fx')), // what a finger finds on the score
    aboveBurst: !burst || z(score) > z(burst),
    score: score.textContent,
    call: document.querySelector(scr.call).textContent,
    inA: document.querySelectorAll(scr.cardA + ' .fx-burst').length,
    inB: document.querySelectorAll(scr.cardB + ' .fx-burst').length,
    cardMoves: document.querySelector(scr.cardA).getAnimations().length,
    servingB: document.querySelector(scr.cardB).classList.contains('serving'),
  };
}, [what, sel, { score: s.score, call: s.call, cardA: s.cardA, cardB: s.cardB }]);

async function shots(browser, options, name, file) {
  if (!SHOTS_DIR) return;
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await Promise.all([['wait', 900], ['start', 330], ['point', 330], ['fault', 330], ['side', 740]].map(async ([what, hold]) => {
    const { ctx, page } = await open(browser, options, `${file}?try=1&hold=${hold}`);
    await page.waitForSelector('.try-panel');
    await page.waitForTimeout(500);
    if (what !== 'wait' && what !== 'start') { await press(page, 'point'); await page.waitForTimeout(1300); } // a game under way
    await press(page, what);
    await page.waitForTimeout(hold + 250);
    await page.screenshot({ path: path.join(SHOTS_DIR, `effects-${name}-${what}.png`) });
    await ctx.close();
  }));
}

const SCREENS = [
  { name: 'tv', options: { viewport: { width: 1920, height: 1080 } }, file: 'live-view.html', cardA: '#tv-team-a', cardB: '#tv-team-b', score: '#tv-team-a .tv-score', call: '#tv-call' },
  { name: 'phone', options: devices['iPhone 13'], file: 'live-game.html', cardA: '#live-team-a', cardB: '#live-team-b', score: '#live-team-a .live-tile-score', call: '#live-call' },
];

async function effects(browser, s) {
  const { ctx, page, calls } = await open(browser, s.options, s.file + '?try=1');
  const n = (t) => `${s.name}: ${t}`;
  await page.waitForSelector('.try-panel');
  await page.waitForTimeout(300);
  const wait = await page.evaluate(async () => {
    const el = [...document.querySelectorAll('.ball-wait')].find((x) => x.offsetWidth);
    const strip = getComputedStyle(el.querySelector('.ball3d i'), '::after');
    const img = new Image(); img.src = strip.backgroundImage.replace(/^url\("?|"?\)$/g, '');
    await img.decode();
    return { hop: getComputedStyle(el.querySelector('.ball-wait-hop')).animationName, turn: strip.animationName, frames: img.naturalWidth / img.naturalHeight, w: el.querySelector('.ball3d').offsetWidth };
  });
  check(n('the waiting ball bounces and turns'), wait.hop === 'ball-hop' && wait.turn === 'ball-turn' && wait.frames === 18 && wait.w >= 24, wait);

  const start = await play(page, 'start', '.fx-start .fx-flyer .ball3d', s);
  check(n('the ball flies across, under a second'), start.seen === 1 && start.ms > 400 && start.ms <= 1000, start);
  check(n('the board is already drawn behind it'), /0 – 0 – 2/.test(start.call), start);
  await page.waitForTimeout(1300);
  const after = await page.evaluate(([a, b]) => ({ fx: document.querySelectorAll('.fx').length, a: getComputedStyle(document.querySelector(a)).opacity, b: getComputedStyle(document.querySelector(b)).opacity, t: getComputedStyle(document.querySelector(a)).transform }), [s.cardA, s.cardB]);
  check(n('and leaves the board as it should be'), after.fx === 0 && after.a === '1' && after.b === '1' && after.t === 'none', after);

  const point = await play(page, 'point', '.fx-burst', s);
  check(n('a point bursts in the winning side only'), point.inA === 1 && point.inB === 0 && point.ms <= 1000, point);
  check(n('behind the score, which has already changed'), point.score === '1' && point.aboveBurst && !point.hitsFx, point);
  await page.waitForTimeout(1300);
  check(n('the burst cleans up'), (await fxCount(page)) === 0);

  const red = await play(page, 'side', '.fx-red', s);
  check(n('a fault flashes red once and can’t be tapped'), red.seen === 1 && !red.hitsFx && red.ms <= 1000, red);
  const side = await play(page, null, '.fx-roller', s);
  check(n('the serve changes sides: the board slides and the ball rolls over'), side.seen === 1 && side.cardMoves > 0 && side.servingB && side.ms <= 1000, side);
  await page.waitForTimeout(1300);
  check(n('nothing is left on screen'), (await fxCount(page)) === 0);

  if (s.name === 'tv') {
    const label = await page.evaluate(() => {
      const el = document.getElementById('tv-flash'); el.textContent = 'Side out'; el.className = 'tv-flash side-b show';
      const a = el.getAnimations()[0]; a.pause(); a.currentTime = 400;
      const f = el.getBoundingClientRect(); const c = document.getElementById('tv-call').getBoundingClientRect(); const p = document.querySelector('.tv-board').getBoundingClientRect();
      const out = { shown: getComputedStyle(el).opacity === '1', below: Math.round(f.top - c.bottom), inBoard: Math.round(p.bottom - f.bottom) };
      el.className = 'tv-flash'; return out;
    });
    check(n('the “Side out” label stays off the call'), label.shown && label.below >= 0 && label.inBoard >= -20, label);
  }

  await play(page, 'fault', '.fx-red', s);
  const second = await page.evaluate(async () => { let rolled = 0; for (let i = 0; i < 90; i += 1) { rolled += document.querySelectorAll('.fx-roller').length; await new Promise((r) => setTimeout(r, 10)); } return rolled; });
  check(n('a second-server fault has no side switch'), second === 0, second);

  const kept = await page.evaluate(() => localStorage.getItem('pickleballLiveGame'));
  check(n('the try-out stores and sends nothing'), kept === null && !calls.some((c) => /getLive$|pushLive|liveTap|liveSave|liveRematch|logGame$/.test(c)), { kept, calls });
  await ctx.close();
}

// What's really drawn: counts pixels in a picture of part of the page. An
// effect frozen halfway must leave the score as readable as before.
async function drawn(page, sel) {
  const box = await page.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; }, sel);
  const png = (await page.screenshot({ clip: box })).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let bright = 0, lime = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] > 185 && d[i + 1] > 185) bright += 1; if (d[i + 1] > 140 && d[i + 1] > d[i] && d[i + 2] < d[i + 1] * 0.75) lime += 1; }
    const all = d.length / 4;
    return { bright: Math.round((bright / all) * 1000) / 1000, lime: Math.round((lime / all) * 1000) / 1000 };
  }, png);
}

async function readable(browser, s) {
  const { ctx, page } = await open(browser, s.options, s.file + '?try=1&hold=330');
  await page.waitForSelector('.try-panel');
  await page.waitForTimeout(500);
  const visibleBall = (await page.locator('.tv-waiting .ball3d').count()) ? '.tv-waiting .ball3d' : '.live-lineup-vs .ball3d';
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause())); // mid-bounce; the next button starts them again
  const waiting = await drawn(page, visibleBall);
  check(`${s.name}: the waiting ball is drawn yellow-green`, waiting.lime > 0.5, waiting);
  await press(page, 'start');
  await page.waitForTimeout(700);
  const flying = await drawn(page, '.fx-flyer .ball3d');
  check(`${s.name}: so is the ball in flight`, flying.lime > 0.5, flying);
  await page.evaluate(() => fxClear());
  await page.waitForTimeout(400);
  const rest = await drawn(page, s.score);
  for (const what of ['point', 'fault']) {
    await press(page, what);
    await page.waitForTimeout(700);
    const mid = await drawn(page, s.score);
    check(`${s.name}: the score reads clearly halfway through a ${what}`, mid.bright > rest.bright * 0.4 && mid.bright > 0.04, { rest, mid });
  }
  await ctx.close();
}

async function reduced(browser, s) {
  const { ctx, page } = await open(browser, s.options, s.file + '?try=1', { reduced: true });
  await page.waitForSelector('.try-panel');
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.seen = 0; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((x) => { if (x.classList && x.classList.contains('fx')) window.seen += 1; }))).observe(document.body, { childList: true, subtree: true }); });
  for (const what of ['start', 'point', 'side', 'fault']) { await press(page, what); await page.waitForTimeout(700); }
  const st = await page.evaluate(([score]) => ({ seen: window.seen, score: document.querySelector(score).textContent, hop: getComputedStyle(document.querySelector('.ball-wait-hop')).animationName }), [s.score]);
  check(`${s.name}, reduced motion: no effect plays, the score still changes`, st.seen === 0 && st.score === '1' && st.hop === 'none', st);
  await ctx.close();
}

async function lockedPhone(browser) {
  const { ctx, page } = await open(browser, devices['iPhone 13'], 'manifest.json');
  await page.evaluate(() => localStorage.removeItem('pickleballAdminPasscode'));
  await page.goto(B + 'live-game.html?try=1');
  await page.waitForSelector('.try-panel');
  await page.waitForTimeout(300);
  await press(page, 'start');
  await page.waitForTimeout(1200);
  check('the try-out works on a phone that isn’t unlocked', await page.isVisible('#live-team-a .live-tile-score'));
  await ctx.close();
}

// The real scorer, with a fake backend: taps count at once whatever the effects do.
async function realScorer(browser) {
  const { ctx, page } = await open(browser, devices['iPhone 13'], 'live-game.html');
  await page.waitForSelector('.player-chip');
  for (const n of players.map((p) => p.Name)) {
    await page.click(`.player-chip[data-player="${n}"]`); await page.waitForTimeout(250);
    if (await page.isVisible('#live-color-done')) { await page.click('#live-color-done'); await page.waitForTimeout(250); }
  }
  await page.click('#live-start');
  await page.waitForFunction(() => !document.querySelector('.live-btn.on-hold'), null, { timeout: 8000 });
  await page.waitForTimeout(200);
  const place = () => page.evaluate(() => ['live-point', 'live-fault'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top + window.scrollY)]; }).join('|'));
  const events = () => page.evaluate(() => JSON.parse(localStorage.getItem('pickleballLiveGame')).events.length);
  const rest = await place();
  const quick = await page.evaluate(() => { document.getElementById('live-point').click(); return { score: document.querySelector('#live-team-a .live-tile-score').textContent, burst: document.querySelectorAll('.fx-burst').length }; });
  check('scorer: the score changes in the same moment as the tap', quick.score === '1' && quick.burst === 1, quick);
  await page.waitForTimeout(400);
  await page.click('#live-fault'); // while the burst is still playing
  const during = [];
  for (let i = 0; i < 6; i += 1) { await page.waitForTimeout(90); during.push(await place()); }
  check('scorer: a tap during an effect counts', (await events()) === 2, await events());
  check('scorer: Point and Fault stay put while the board shakes', during.every((p) => p === rest), { rest, during });
  await page.waitForTimeout(1200);
  const broken = await page.evaluate(() => { window.fxNode = () => { throw new Error('broken effect'); }; document.getElementById('live-point').click(); return document.querySelector('#live-team-b .live-tile-score').textContent; });
  await page.waitForTimeout(400);
  check('scorer: a broken effect can’t break scoring', broken === '1' && (await events()) === 3, { broken, events: await events() });
  await ctx.close();
}

(async () => {
  const browser = await launch();
  await Promise.all(SCREENS.map((s) => effects(browser, s)));
  await Promise.all([...SCREENS.map((s) => reduced(browser, s)), realScorer(browser), lockedPhone(browser)]);
  await Promise.all(SCREENS.map((s) => readable(browser, s)));
  for (const s of SCREENS) await shots(browser, s.options, s.name, s.file);
  await browser.close();
  report('effects', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
