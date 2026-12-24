// Phase 27: weekly and monthly recaps, on the practice copy (?api=demo),
// which runs the real league backend in the page. The clock stands on a
// Monday morning, so last week's recap has just come out. Checks the Wrapped
// page's new chips, a week's and a month's stories (every card on a small and
// a large iPhone screen), links, the back button, the Leaderboard link, the
// Leagues page, and leagues without recaps. (The notice choice:
// push-settings.test.js.)
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');

const SHOTS = process.env.SHOTS === '1';
const B = 'http://localhost:8765/';
const MONDAY = '2026-12-28T15:30:00Z'; // 9:30 AM Central
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  const marks = (page, sel) => page.$$eval(sel, (els) => els.map((e) => e.innerText).filter((t) => /[.,:;!?…]/.test(t.replace(/(\d)[.,:](?=\d)/g, '$1'))));

  // `calm` turns motion off: the cards come at once, so the sizes get checked fast.
  async function phone(device, when = MONDAY, state, { viewport, calm } = {}) {
    const ctx = await browser.newContext({ ...devices[device], ...(viewport ? { viewport } : {}), ...(calm ? { reducedMotion: 'reduce' } : {}), ...(state ? { storageState: state } : {}) });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${device}: ${e.message}`));
    await page.clock.setFixedTime(new Date(when));
    return { ctx, page };
  }
  const tiles = (page) => page.waitForSelector('.wr-tile', { timeout: 30000 });
  const at = (page, n) => page.waitForFunction((x) => wr.index === x, n, { timeout: 6000 }).then(() => true, () => false);
  const unlocked = (page) => page.waitForFunction(() => !document.getElementById('wr-story').hidden && !document.getElementById('wr-story').classList.contains('is-locked'), null, { timeout: 6000 }).then(() => true, () => false);
  const text = (page, k, sel) => page.$eval(`.wr-card[data-key="${k}"] ${sel}`, (el) => el.textContent);

  // Opens a story from its tile: three taps on the ball, then every card.
  async function walk(page, who, label, calm = false) {
    await page.click(`.wr-tile[data-who="${who}"]`);
    if (who !== '__league__') {
      await page.waitForSelector('.wr-bigball');
      for (let i = 0; i < (calm ? 1 : 3); i += 1) { await page.keyboard.press('Enter'); await page.waitForTimeout(80); }
    }
    check(R, `${label}: the story opens`, await unlocked(page));
    const n = await page.evaluate(() => wr.cards.length);
    const cards = [];
    for (let i = 0; i < n; i += 1) {
      if (i) await page.keyboard.press('ArrowRight');
      if (!await at(page, i)) { check(R, `${label}: reached card ${i + 1}`, false); break; }
      await page.waitForTimeout(calm ? 40 : i ? 450 : 250);
      // Nothing sticks out sideways, and the whole card fits without scrolling.
      const seen = await page.evaluate(() => {
        const card = document.querySelectorAll('.wr-card')[wr.index];
        const inner = card.querySelector('.wr-inner');
        const box = card.getBoundingClientRect();
        const wide = Array.from(card.querySelectorAll('.wr-stack *')).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && !el.closest('svg') && !el.classList.contains('visually-hidden') && (r.right > box.right + 1 || r.left < box.left - 1); }).map((el) => el.className);
        return { key: card.dataset.key, over: inner.scrollWidth - inner.clientWidth, tall: inner.scrollHeight - inner.clientHeight, wide };
      });
      cards.push(seen);
      if (SHOTS) { await page.waitForTimeout(1600); await page.screenshot({ path: `recaps-${label.replace(/\W+/g, '-')}-${i + 1}-${seen.key}.png` }); }
    }
    check(R, `${label}: every card fits the width`, cards.every((c) => c.over <= 1 && !c.wide.length), cards.filter((c) => c.over > 1 || c.wide.length));
    check(R, `${label}: no card needs scrolling`, cards.every((c) => c.tall <= 1), cards.filter((c) => c.tall > 1));
    check(R, `${label}: no punctuation`, (await marks(page, '#wr-deck')).length === 0, await marks(page, '#wr-deck'));
    return cards.map((c) => c.key);
  }

  const { ctx, page } = await phone('iPhone 13');
  // ---- The chips: years, then nights, weeks and months, newest first ----
  await page.goto(B + 'wrapped.html?api=demo&year=2026');
  await tiles(page);
  await page.waitForSelector('.wr-chip.is-recap', { timeout: 10000 });
  const chips = await page.$$eval('.wr-chip', (cs) => cs.map((c) => c.innerText.replace(/\s+/g, ' ')));
  check(R, 'a week and a month among the nights', chips[0] === 'Year 2026' && chips.includes('Week Dec 21–27') && chips.includes('Month November') && chips.indexOf('Week Dec 21–27') < chips.findIndex((c) => /Dec 2[2-7]$/.test(c)), chips);
  check(R, 'the year still opens first', (await page.textContent('#wr-hero')) === 'Your year wrapped' && /in 2026/.test(await page.textContent('#wr-lede')));
  const state = await ctx.storageState();

  // ---- A week ----
  await page.click('.wr-chip[data-kind="week"]');
  await page.waitForFunction(() => document.getElementById('wr-hero').textContent === 'Your week wrapped' && document.querySelector('.wr-tile'), null, { timeout: 10000 });
  check(R, 'who played, and when', /^\d+ games and 8 players from Dec 21 to 27\nTap your name$/.test(await page.textContent('#wr-lede')), await page.textContent('#wr-lede'));
  check(R, 'the link names the week', /week=2026-12-21/.test(page.url()) && !/year=|night=/.test(page.url()), page.url());
  check(R, 'only the week’s chip is lit', (await page.$$eval('.wr-chip[aria-pressed="true"]', (cs) => cs.map((c) => c.dataset.kind).join())) === 'week');
  check(R, 'no punctuation on the first page', (await marks(page, '#wr-home')).length === 0, await marks(page, '#wr-home'));
  check(R, 'the first page fits', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (SHOTS) await page.screenshot({ path: 'recaps-week-home.png', fullPage: true });
  const who = await page.$eval('.wr-tile', (t) => t.dataset.who);
  const week = await walk(page, who, 'week');
  check(R, 'a player’s week', week[0] === 'title' && week[1] === 'games' && week.includes('change') && week.includes('tape') && week[week.length - 1] === 'end', week);
  check(R, 'a ball for every game of the week', await page.evaluate(() => document.querySelectorAll('.wr-card[data-key="games"] .wr-days i').length === wr.recap.players.find((p) => p.name === wr.who).games));
  check(R, 'the end leads on', /The whole week.*Next up is .*All players/.test(await text(page, 'end', '.wr-actions')), await text(page, 'end', '.wr-actions'));
  await page.click('.wr-actions [data-who="__league__"]');
  check(R, 'to the whole week', await unlocked(page) && (await text(page, 'title', '.wr-name')) === 'Dec 21–27');
  await page.goBack();
  await page.waitForFunction(() => document.getElementById('wr-story').hidden, null, { timeout: 5000 });
  check(R, 'back to the week’s tiles, one opened', /week=2026-12-21/.test(page.url()) && (await page.$$('.wr-tile-ball')).length === 7, page.url());

  // A week and its Monday night share a date: they open on their own.
  const nights = await page.evaluate(() => { const a = wrOpenedKey(); const was = wr.span; wr.span = wrappedNightSpan('2026-12-21'); const b = wrOpenedKey(); wr.span = was; return [a, b]; });
  check(R, 'opened balls are kept apart from the night’s', nights[0] !== nights[1], nights);

  // ---- A month, from a link ----
  // (A phone that has opened many recaps keeps only a few of them.)
  await page.evaluate(() => { for (let i = 1; i < 8; i += 1) localStorage.setItem(`pickleballCache:x:getRecap:{"kind":"week","key":"2026-0${i}-01"}`, '{}'); });
  await page.goto(B + 'wrapped.html?month=2026-11');
  await tiles(page);
  await page.waitForFunction(() => Object.keys(localStorage).filter((k) => k.includes(':getRecap:')).length === 1, null, { timeout: 8000 }).catch(() => {});
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes(':getRecap:')));
  check(R, 'old recaps don’t pile up on the phone', kept.length === 1 && kept[0].includes('2026-11'), kept);
  check(R, 'a link opens the month', (await page.textContent('#wr-hero')) === 'Your November wrapped' && /in November 2026\nTap your name$/.test(await page.textContent('#wr-lede')), await page.textContent('#wr-lede'));
  const month = await walk(page, await page.$eval('.wr-tile', (t) => t.dataset.who), 'month');
  check(R, 'a player’s month', month[1] === 'games' && ['winrate', 'rating', 'grid'].every((k) => month.includes(k)) && (await page.$$('.wr-card[data-key="games"] .wr-calendar li')).length === 37, month);
  await page.keyboard.press('Escape');
  const whole = await walk(page, '__league__', 'whole-month');
  check(R, 'the league’s month', ['calendar', 'most-games', 'best-record', 'tape'].every((k) => whole.includes(k)), whole);
  await page.goto(B + 'wrapped.html?month=2026-02');
  await page.waitForFunction(() => /No recap for February 2026/.test(document.getElementById('wr-lede').textContent), null, { timeout: 10000 });
  check(R, 'a month without one says so', (await page.$$('.wr-tile')).length === 0);
  await page.click('.wr-chip[data-kind="year"]');
  await page.waitForFunction(() => document.querySelectorAll('.wr-tile').length > 9);
  check(R, 'and the year is still one tap away', /year=2026/.test(page.url()) && !/month=/.test(page.url()), page.url());

  // ---- The Leaderboard and the Leagues page ----
  await page.goto(B + 'index.html');
  await page.waitForSelector('#wrapped-recap:not([hidden])', { timeout: 15000 });
  const link = await page.$eval('#wrapped-recap', (a) => [a.querySelector('strong').textContent, a.getAttribute('href')]);
  check(R, 'Monday: the Leaderboard links to last week', link[0] === 'Last week wrapped' && link[1] === 'wrapped.html?week=2026-12-21', link);
  if (SHOTS) await page.screenshot({ path: 'recaps-leaderboard.png' });
  await page.goto(B + 'leagues.html');
  await page.waitForFunction(() => /comes out on Monday/.test(document.getElementById('recaps-card').textContent) && document.getElementById('recaps-link').offsetParent, null, { timeout: 15000 });
  check(R, 'the Leagues page says when, and links to the newest', (await page.$eval('#recaps-link', (a) => a.getAttribute('href'))) === 'wrapped.html?week=2026-12-21');
  await ctx.close();

  // Thursday, and New Year's Day.
  for (const [when, title, href] of [['2026-12-31T18:00:00Z', null, null], ['2027-01-01T15:30:00Z', 'December wrapped', 'wrapped.html?month=2026-12']]) {
    const later = await phone('iPhone 13', when, state);
    await later.page.goto(B + 'index.html');
    await later.page.waitForFunction(() => currentGamesLoaded, null, { timeout: 15000 });
    await later.page.waitForTimeout(700);
    const seen = await later.page.$eval('#wrapped-recap', (a) => (a.hidden ? [null, null] : [a.querySelector('strong').textContent, a.getAttribute('href')]));
    check(R, `the Leaderboard on ${when.slice(0, 10)}`, seen[0] === title && seen[1] === href, seen);
    await later.ctx.close();
  }

  // ---- A small iPhone and a large one ----
  // (375 by 548 is what Safari leaves of an iPhone SE between its own bars.)
  const both = [['week=2026-12-21', 'week'], ['month=2026-11', 'month']];
  for (const [device, label, stories, viewport] of [['iPhone SE', 'small', both], ['iPhone SE', 'small in Safari', both.slice(1), { width: 375, height: 548 }], ['iPhone 14 Pro Max', 'large', both]]) {
    const p = await phone(device, MONDAY, state, { viewport, calm: true });
    for (const [q, name] of stories) {
      await p.page.goto(B + 'wrapped.html?' + q);
      await tiles(p.page);
      await walk(p.page, await p.page.$eval('.wr-tile', (t) => t.dataset.who), `${label} ${name}`, true);
      await p.page.keyboard.press('Escape');
      await walk(p.page, '__league__', `${label} whole ${name}`, true);
    }
    await p.ctx.close();
  }

  // ---- On a computer the picked chip is in view too ----
  const desk = await phone('Desktop Chrome', MONDAY, state);
  for (const q of ['week=2026-12-21', 'month=2026-11']) {
    await desk.page.goto(B + 'wrapped.html?' + q);
    await tiles(desk.page);
    const seen = await desk.page.waitForFunction(() => {
      const row = document.getElementById('wr-when').getBoundingClientRect();
      const chip = document.querySelector('.wr-chip[aria-pressed="true"]').getBoundingClientRect();
      return chip.left >= row.left && chip.right <= row.right;
    }, null, { timeout: 4000 }).then(() => true, () => false);
    check(R, `a computer shows the picked chip: ${q}`, seen);
  }
  await desk.ctx.close();

  // ---- Leagues on other plans ----
  const other = await phone('iPhone 13', MONDAY, state);
  const op = other.page;
  await op.goto(B + 'wrapped.html?league=lite-practice-league&year=2026');
  await tiles(op);
  await op.waitForTimeout(500);
  check(R, 'Lite: Wrapped as before, no weeks or months', (await op.$$('.wr-chip.is-recap')).length === 0 && (await op.$$('.wr-tile')).length > 4);
  await op.goto(B + 'wrapped.html?week=2026-12-21');
  await op.waitForFunction(() => /come with Pro and Club/.test(document.getElementById('wr-lede').textContent), null, { timeout: 10000 });
  check(R, 'Lite: a link to a week says which plans have it', true);
  await other.ctx.close();

  report('recaps', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
