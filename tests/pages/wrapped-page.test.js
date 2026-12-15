// Phase 13: Pickleballers Wrapped. The year in review draws from the fake
// league (all 95 games, made-up names), steps through with Next, Back, tap
// and arrow keys, switches to one player's year, remembers it in the link,
// and the leaderboard shows the Wrapped link only in December and January.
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
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00'));
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const R = [];
  const current = () => page.$eval('.wr-card.is-current', (c) => ({ key: c.dataset.key, lead: c.querySelector('.wr-lead').textContent, big: c.querySelector('.wr-big').textContent, line: c.querySelector('.wr-line').textContent }));
  const keys = () => page.$$eval('.wr-card', (cs) => cs.map((c) => c.dataset.key));
  const settle = () => page.waitForTimeout(700);

  await page.goto(B + 'wrapped.html');
  await page.waitForSelector('.wr-card.is-current');
  check(R, 'title names the year', (await page.textContent('#wr-title')) === '2026 Wrapped');
  const league = await keys();
  check(R, 'league cards in order', league.join() === 'games,busiest,most-games,best-record,duo,rivalry,streak,close,outro', league.join());
  let c = await current();
  check(R, 'opens on the games total', c.big === '95' && /1,608 points, 11 players/.test(c.line), c);
  check(R, 'counter and Back', (await page.textContent('#wr-count')) === '1 of 9' && await page.isDisabled('#wr-prev'));
  if (SHOTS) await page.screenshot({ path: 'wrapped-1.png' });

  await page.click('#wr-next'); await settle();
  c = await current();
  check(R, 'Next shows the busiest day', c.key === 'busiest' && c.big === 'Sep 6' && /10 games/.test(c.line), c);
  const ball = await page.$eval('#wr-ball', (b) => b.style.left);
  check(R, 'ball moves along the line', ball === '12.5%', ball);

  // Tap the right side of the card to go on, the left side to go back.
  const box = await (await page.$('#wr-deck')).boundingBox();
  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height / 2); await settle();
  c = await current();
  check(R, 'tap right goes forward', c.key === 'most-games' && c.big === 'Jody Jarvis' && c.line === '71 games.', c);
  if (SHOTS) await page.screenshot({ path: 'wrapped-name.png' });
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height / 2); await settle();
  check(R, 'tap left goes back', (await current()).key === 'busiest');

  await page.focus('#wr-deck');
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(150); }
  await settle();
  c = await current();
  check(R, 'arrow keys step through', c.key === 'rivalry' && c.big === 'Jody Jarvis vs Nate Jordan' && /leads 23–11/.test(c.line), c);
  check(R, 'deck scrolled to the card', await page.$eval('#wr-deck', (d) => Math.round(d.scrollLeft / d.clientWidth)) === 5);

  for (let i = 0; i < 3; i++) { await page.click('#wr-next'); await page.waitForTimeout(150); }
  await settle();
  check(R, 'last card offers Start over', (await current()).key === 'outro' && (await page.textContent('#wr-next')) === 'Start over');
  await page.click('#wr-next'); await settle();
  check(R, 'Start over goes back to the first card', (await current()).key === 'games');

  // One player's year, kept in the link.
  await page.selectOption('#wr-player', 'Nate Jordan'); await settle();
  const mine = await keys();
  check(R, 'player cards', mine.join() === 'p-games,p-winrate,p-partner,p-nemesis,p-edge,p-streak,p-day,outro', mine.join());
  c = await current();
  check(R, 'player opener', c.lead === 'Nate Jordan played' && c.big === '67' && /39 wins, 28 losses/.test(c.line), c);
  check(R, 'link remembers the player', /[?&]player=Nate\+Jordan/.test(page.url()) && /year=2026/.test(page.url()), page.url());
  await page.click('#wr-next'); await settle();
  c = await current();
  check(R, 'win rate with league place', c.big === '58%' && c.line === '3rd of 7 players with 10+ games.', c);
  if (SHOTS) await page.screenshot({ path: 'wrapped-player.png' });
  await page.reload(); await page.waitForSelector('.wr-card.is-current'); await settle();
  check(R, 'reload keeps the player', (await page.inputValue('#wr-player')) === 'Nate Jordan' && (await current()).key === 'p-games');
  check(R, 'one year, so no year picker', await page.isHidden('#wr-year'));

  // A year with no games says so instead of drawing empty cards.
  await page.goto(B + 'wrapped.html?year=2025'); await page.waitForSelector('.wr-empty');
  check(R, 'empty year explains itself', /No games in 2025 yet/.test(await page.textContent('.wr-empty')) && await page.isHidden('#wr-nav'));

  // Names are text, never HTML.
  const xss = await page.evaluate(() => {
    wr.games = [{ GameId: 'x1', Date: '2026-03-01T10:00:00', Format: 'Singles', SideA_Player1: '<img src=x onerror=window.__pwned=1>', SideA_Player2: '', SideB_Player1: 'Pat', SideB_Player2: '', ScoreA: 11, ScoreB: 9, Winner: 'A' }];
    wr.year = 2026; wr.player = ''; wrRender();
    return { imgs: document.querySelectorAll('#wr-deck img').length, pwned: Boolean(window.__pwned) };
  });
  check(R, 'player names are escaped', xss.imgs === 0 && !xss.pwned, xss);

  // Leaderboard link: December and January only.
  for (const [when, want] of [['2026-12-14T12:00:00', '2026 Wrapped'], ['2027-01-10T12:00:00', '2026 Wrapped'], ['2027-03-01T12:00:00', null]]) {
    const lp = await ctx.newPage(); lp.on('pageerror', (e) => errors.push('index: ' + e.message));
    await lp.clock.setFixedTime(new Date(when));
    await lp.goto(B + 'index.html'); await lp.waitForSelector('.podium-spot');
    const seen = await lp.$eval('#wrapped-teaser', (a) => (a.hidden ? null : a.querySelector('strong').textContent));
    check(R, `leaderboard link on ${when.slice(0, 10)}`, seen === want, seen);
    if (SHOTS && want && when.startsWith('2026')) await lp.screenshot({ path: 'wrapped-teaser.png' });
    await lp.close();
  }

  report('wrapped-page', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
