// Phase 13, rebuilt in Phase 21: Pickleballers Wrapped. On the fake league
// (all 95 games, made-up names): the player tiles, the ball that opens in
// three taps, stepping through a story by key, tap and arrow button, one
// league night, links that open a story, the phone's back button, reduced
// motion, and the links on the leaderboard.
process.env.FULL_GAMES = '1';
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const SHOTS = process.env.SHOTS === '1';
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const R = [];
  const count = () => page.textContent('#wr-count');
  const key = () => page.evaluate(() => document.querySelectorAll('.wr-card')[wr.index].dataset.key);
  const keys = () => page.$$eval('.wr-card', (cs) => cs.map((c) => c.dataset.key).join());
  const at = (n) => page.waitForFunction((x) => wr.index === x, n, { timeout: 5000 }).then(() => true, () => false);
  const text = (k, sel) => page.$eval(`.wr-card[data-key="${k}"] ${sel}`, (el) => el.textContent);
  const open = () => page.waitForFunction(() => !document.getElementById('wr-story').hidden && !document.getElementById('wr-story').classList.contains('is-locked'), null, { timeout: 5000 }).then(() => true, () => false);
  const closed = () => page.waitForFunction(() => document.getElementById('wr-story').hidden, null, { timeout: 5000 }).then(() => true, () => false);
  const tile = (who) => `.wr-tile[data-who="${who}"]`;

  // ---- Home ----
  await page.goto(B + 'wrapped.html?year=2026');
  await page.waitForSelector('.wr-tile');
  check(R, 'one tile per player, and the league', (await page.$$('.wr-tile')).length === 12);
  check(R, 'home sums up the year', /95 games and 11 players in 2026/.test(await page.textContent('#wr-lede')), await page.textContent('#wr-lede'));
  check(R, 'most games comes first', (await page.$eval('.wr-tile', (t) => t.dataset.who)) === 'Jody Jarvis');
  check(R, 'a tile has a short name, a nickname and a record', /Jamie C.*The one to beat.*40–12 in 52 games/.test(await page.textContent(tile('Jamie Cole'))), await page.textContent(tile('Jamie Cole')));
  check(R, 'a chip for the year and each league night', (await page.$$('.wr-chip')).length === 13 && (await page.textContent('.wr-chip[aria-pressed="true"]')) === 'Year2026');
  // Noah's rule: no punctuation in the wording. Inside a number (2,339) is fine.
  const marks = (sel) => page.$$eval(sel, (els) => els.map((e) => e.innerText).filter((t) => /[.,:;!?…]/.test(t.replace(/(\d)[.,:](?=\d)/g, '$1'))));
  check(R, 'no punctuation on the first page', (await marks('#wr-home')).length === 0, await marks('#wr-home'));
  check(R, 'every tile starts unopened', (await page.$$('.wr-tile-ball')).length === 11);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check(R, 'home fits the phone', fits);
  if (SHOTS) await page.screenshot({ path: 'wrapped-home.png', fullPage: true });

  // ---- The ball: three taps ----
  await page.click(tile('Nate Jordan'));
  await page.waitForSelector('.wr-bigball');
  check(R, 'the story starts closed', await page.$eval('#wr-story', (s) => s.classList.contains('is-locked')));
  check(R, 'the page behind it is out of reach', await page.$eval('main', (m) => m.inert));
  check(R, 'the link names the player', /player=Nate\+Jordan/.test(page.url()), page.url());
  await page.waitForTimeout(1100);
  if (SHOTS) await page.screenshot({ path: 'wrapped-ball.png' });
  check(R, 'no punctuation on the ball or the cards', (await marks('#wr-deck')).length === 0, await marks('#wr-deck'));
  // Noah's phone lost the tap line and the circles behind the court. They must
  // sit on screen with nothing over them, and nothing here may be tilted in 3D:
  // iPhone Safari draws a tilted layer over the ones in front of it.
  const sign = (p) => p.evaluate(() => {
    const seen = (el) => {
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight && s.opacity === '1' && s.visibility === 'visible' && el.parentNode.contains(top);
    };
    const ball = document.querySelector('.wr-bigball').getBoundingClientRect();
    const hint = document.querySelector('.wr-unwrap-hint');
    return {
      hint: seen(hint), gap: Math.round(hint.getBoundingClientRect().top - ball.bottom),
      circles: Array.from(document.querySelectorAll('.wr-pips i')).filter(seen).length,
      tilted: Array.from(document.querySelectorAll('.wr-unwrap, .wr-unwrap *')).filter((el) => /matrix3d/.test(getComputedStyle(el).transform)).map((el) => el.className),
    };
  });
  const s0 = await sign(page);
  check(R, 'the tap sign sits right under the ball, in plain sight', s0.hint && s0.gap >= 0 && s0.gap < 60, s0);
  check(R, 'three circles in plain sight, on a court that is drawn flat', s0.circles === 3 && s0.tilted.length === 0, s0);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 548 });
  const short = await sign(page);
  check(R, 'a short phone shows them too', short.hint && short.circles === 3, short);
  await page.setViewportSize(size);
  await page.click('.wr-unwrap-hint', { force: true }); // it bobs, so it never counts as still
  check(R, 'a tap on the sign counts', (await page.textContent('.wr-unwrap-hint')) === 'Again');
  check(R, 'one tap', (await page.textContent('.wr-unwrap-hint')) === 'Again' && (await page.$$('.wr-pips .on')).length === 1);
  await page.click('.wr-bigball');
  check(R, 'two taps', (await page.textContent('.wr-unwrap-hint')) === 'One more');
  const s2 = await sign(page);
  check(R, 'the sign and the circles stay until the last tap', s2.hint && s2.circles === 3 && (await page.$$('.wr-pips .on')).length === 2, s2);
  await page.click('.wr-bigball');
  check(R, 'the last circle fills', (await page.$$('.wr-pips .on')).length === 3);
  check(R, 'three taps open it', await open());
  check(R, 'player cards in order', (await keys()) === 'title,games,winrate,partners,rivals,rings,streak,day,scores,grid,end', await keys());
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: 'wrapped-title.png' }); }

  // ---- Moving through ----
  await page.keyboard.press('ArrowRight');
  check(R, 'arrow key goes on', await at(1) && (await count()) === '2 of 11', await count());
  await page.waitForTimeout(1500);
  check(R, 'the number counts up to 67', (await text('games', '.wr-big')) === '67' && (await page.$$('.wr-card[data-key="games"] .wr-balls .on')).length === 39);
  const ball = () => page.evaluate(() => {
    const b = document.getElementById('wr-ball').getBoundingClientRect();
    const lit = Array.from(document.querySelectorAll('#wr-segments .on')).pop().getBoundingClientRect();
    return { gap: Math.abs((b.left + b.width / 2) - lit.right), clear: document.getElementById('wr-close').getBoundingClientRect().left - b.right };
  });
  check(R, 'the ball leads the lit line', (await ball()).gap < 4, await ball());
  const box = await (await page.$('#wr-deck')).boundingBox();
  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.8);
  check(R, 'a tap on the right goes on', await at(2) && (await text('winrate', '.wr-head')) === '58%\n3rd of 7', await text('winrate', '.wr-head'));
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.8);
  check(R, 'a tap on the left goes back', await at(1));
  for (let i = 2; i <= 10; i += 1) {
    await page.keyboard.press('ArrowRight');
    if (!await at(i)) check(R, `reached card ${i + 1}`, false, await key());
    if (SHOTS) { await page.waitForTimeout(1900); await page.screenshot({ path: `wrapped-${i + 1}-${await key()}.png` }); }
    const over = await page.evaluate(() => { const c = document.querySelectorAll('.wr-inner')[wr.index]; return c.scrollWidth - c.clientWidth; });
    check(R, `card ${i + 1} fits the width`, over <= 1, over);
  }
  await page.waitForTimeout(500);
  check(R, 'on the last card the ball stays clear of the X', (await ball()).clear > 0, await ball());
  check(R, 'the last card offers the league and the next player', /The whole league.*Next up is .*All players/.test(await text('end', '.wr-actions')), await text('end', '.wr-actions'));

  // ---- From story to story, and out ----
  await page.click('.wr-actions [data-who="__league__"]');
  check(R, 'the league story opens without a ball', await open() && (await keys()) === 'title,games,busiest,most-games,best-record,duo,rivalry,streak,close,end', await keys());
  check(R, 'league facts', (await text('busiest', '.wr-head')) === '10 games on Sep 6' && (await text('rivalry', '.wr-head')) === 'Nate vs Jody' && (await text('close', '.wr-head')) === '20 games were that close');
  await page.goBack();
  check(R, 'the back button returns to the tiles', await closed() && !/view=|player=/.test(page.url()), page.url());
  check(R, 'the opened tile lost its ball', (await page.$$('.wr-tile-ball')).length === 10 && !(await page.$(`${tile('Nate Jordan')} .wr-tile-ball`)));
  await page.click(tile('Nate Jordan'));
  check(R, 'an opened story skips the ball', await open() && !(await page.$('.wr-bigball')));
  await page.click('#wr-close');
  check(R, 'the X closes it', await closed() && !(await page.$eval('main', (m) => m.inert)));

  // ---- One league night ----
  await page.click('.wr-chip[data-key="2026-11-05"]');
  await page.waitForFunction(() => /Thursday/.test(document.getElementById('wr-hero').textContent) && document.querySelector('.wr-tile'));
  check(R, 'a night has its own tiles', /9 games and 7 players on Nov 5/.test(await page.textContent('#wr-lede')) && (await page.$$('.wr-tile')).length === 8, await page.textContent('#wr-lede'));
  check(R, 'the link names the night', /night=2026-11-05/.test(page.url()) && !/year=/.test(page.url()), page.url());
  await page.click(tile('Nate Jordan'));
  await page.waitForSelector('.wr-bigball');
  for (let i = 0; i < 3; i += 1) { await page.keyboard.press('Enter'); await page.waitForTimeout(80); }
  check(R, 'the ball opens from the keyboard too', await open());
  check(R, 'the night card counts every game', /^7 of 9 games\n5–2 and \+13$/.test(await text('games', '.wr-head')) && (await page.$$('.wr-card[data-key="games"] .wr-strip li')).length === 9, await text('games', '.wr-head'));
  if (SHOTS) { await page.keyboard.press('ArrowRight'); await at(1); await page.waitForTimeout(1200); await page.screenshot({ path: 'wrapped-night.png' }); }
  await page.keyboard.press('Escape');
  check(R, 'Escape closes it', await closed());

  // ---- Links, empty years, odd names ----
  await page.goto(B + 'wrapped.html?year=2026&player=Jamie+Cole');
  check(R, 'a link opens that player’s ball', Boolean(await page.waitForSelector('.wr-bigball')) && /Jamie C\nThis one’s yours/.test(await page.textContent('.wr-unwrap-name')));
  await page.goto(B + 'wrapped.html?year=2026&player=Nobody'); await page.waitForSelector('.wr-tile');
  check(R, 'an unknown name shows the tiles', await page.isHidden('#wr-story'));
  await page.goto(B + 'wrapped.html?year=2025');
  await page.waitForFunction(() => /No games in 2025/.test(document.getElementById('wr-lede').textContent));
  check(R, 'an empty year explains itself', (await page.$$('.wr-tile')).length === 0 && await page.isHidden('#wr-story'));
  const xss = await page.evaluate(async () => {
    wr.games = [1, 2, 3].map((i) => ({ GameId: 'x' + i, Date: '2026-03-01T18:00:00', Format: 'Singles', SideA_Player1: '<img src=x onerror=window.__pwned=1>', SideA_Player2: '', SideB_Player1: 'Pat', SideB_Player2: '', ScoreA: 11, ScoreB: 9, Winner: 'A' }));
    wr.tones = wrappedTones(wr.games);
    await wrLoadSpan(wrappedYearSpan(2026), WR_ALL);
    await wrLoadSpan(wrappedNightSpan('2026-03-01'), '<img src=x onerror=window.__pwned=1>');
    return { imgs: Array.from(document.querySelectorAll('main img, #wr-story img')).filter((i) => i.getAttribute('src') === 'x').length, pwned: Boolean(window.__pwned) };
  });
  check(R, 'player names are escaped', xss.imgs === 0 && !xss.pwned, xss);

  // ---- Reduced motion: one tap, no confetti ----
  const calm = await browser.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
  await routeFakeBackend(calm);
  const quiet = await calm.newPage(); quiet.on('pageerror', (e) => errors.push('calm: ' + e.message));
  await quiet.goto(B + 'wrapped.html?year=2026&player=Nate+Jordan');
  await quiet.waitForSelector('.wr-bigball');
  const calmSign = await sign(quiet);
  check(R, 'reduced motion keeps the tap sign', calmSign.hint, calmSign);
  await quiet.click('.wr-bigball');
  await quiet.waitForTimeout(300);
  check(R, 'reduced motion opens in one tap, without confetti', !(await quiet.$('.wr-bigball')) && !(await quiet.$('.wr-confetti')) && !(await quiet.$eval('#wr-story', (s) => s.classList.contains('is-locked'))));
  await calm.close();

  // ---- Leaderboard links: the year in December and January, a night for three days ----
  for (const [when, year, night] of [['2026-12-14T12:00:00', '2026 Wrapped', null], ['2027-01-10T12:00:00', '2026 Wrapped', null], ['2027-03-01T12:00:00', null, null],
    ['2026-11-06T12:00:00', null, 'Thursday wrapped'], ['2026-11-08T12:00:00', null, 'Thursday wrapped'], ['2026-11-09T12:00:00', null, null]]) {
    const lp = await ctx.newPage(); lp.on('pageerror', (e) => errors.push('index: ' + e.message));
    await lp.clock.setFixedTime(new Date(when));
    await lp.goto(B + 'index.html'); await lp.waitForSelector('.podium-spot');
    await lp.waitForFunction(() => currentGamesLoaded);
    const seen = await lp.evaluate(() => ['wrapped-teaser', 'wrapped-night'].map((id) => { const a = document.getElementById(id); return a.hidden ? null : a.querySelector('strong').textContent; }));
    check(R, `leaderboard links on ${when.slice(0, 10)}`, seen[0] === year && seen[1] === night, seen);
    if (night) check(R, 'the night link opens that night', /night=2026-11-05$/.test(await lp.$eval('#wrapped-night', (a) => a.href)));
    if (SHOTS && night) await lp.screenshot({ path: 'wrapped-teaser.png' });
    await lp.close();
  }

  report('wrapped-page', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
