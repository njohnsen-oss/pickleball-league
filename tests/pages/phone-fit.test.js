// Phase 28: nothing sticks out on a phone. The Live setup cards (the Courts
// button and the color chip), matchmaking's ways to pair up, the Share page's
// button, the live screen when followed from a phone on a practice or test
// league, and the operator's list, from the smallest iPhone to the largest.
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';
const WIDTHS = [320, 360, 375, 390, 393, 402, 414, 430, 440];

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const out = { live: [], chips: [], modes: [], pageWide: [], strip: [], operator: [] };
  const wide = async (name, w) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (over > 1) out.pageWide.push(`${name} ${w}: ${over}px too wide`); };

  await p.goto(BASE + 'live-game.html?api=demo');
  await p.waitForSelector('#live-player-grid .player-chip', { timeout: 30000 });
  out.courtsButtons = await p.locator('.live-swap-court').count();
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(150);
    const stuck = await p.evaluate(() => Array.from(document.querySelectorAll('.live-lineup-team')).flatMap((card) => {
      const box = card.getBoundingClientRect();
      return Array.from(card.querySelectorAll('.live-lineup-head *, .live-color-chip, .live-color-chip *')).filter((el) => el.getBoundingClientRect().right > box.right - 4 || el.getBoundingClientRect().left < box.left + 4).map((el) => `${el.className} by ${Math.round(el.getBoundingClientRect().right - box.right)}px`);
    }));
    if (stuck.length) out.live.push(`${w}: ${stuck.join(', ')}`);
    const cut = await p.evaluate(() => Array.from(document.querySelectorAll('.live-color-chip')).filter((el) => el.scrollWidth > el.clientWidth + 1).length);
    if (cut) out.chips.push(w);
    await wide('live setup', w);
  }

  await p.goto(BASE + 'matchmaking.html');
  await p.waitForSelector('#mm-mode button', { timeout: 30000 });
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(100);
    const cut = await p.evaluate(() => Array.from(document.querySelectorAll('#mm-mode button')).filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
    if (cut.length) out.modes.push(`${w}: ${cut.join(', ')}`);
    await wide('matchmaking', w);
  }

  await p.goto(BASE + 'live-view.html');
  await p.waitForSelector('.demo-note', { timeout: 30000 });
  await p.waitForTimeout(800);
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(100);
    await wide('live screen', w);
    const hit = await p.evaluate(() => { const b = document.getElementById('reset-demo').getBoundingClientRect(); const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return el && el.id; });
    if (hit !== 'reset-demo') out.strip.push(w);
  }

  // The Share page's one button: dark words on the lime, like every other.
  await p.goto(BASE + 'share.html?url=' + encodeURIComponent('https://example.test/x') + '&text=hello');
  await p.waitForSelector('#share-actions .btn, #share-card .btn', { timeout: 15000 });
  out.shareButton = await p.evaluate(() => {
    const el = document.querySelector('#share-actions .btn, #share-card .btn');
    const probe = Object.assign(document.createElement('button'), { className: 'btn', textContent: 'x' });
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return getComputedStyle(el).color === want;
  });

  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: 'Test Operator' }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
  for (const w of [320, 375]) {
    await p.setViewportSize({ width: w, height: 844 });
    await wide('leagues', w);
    const past = await p.evaluate(() => Array.from(document.querySelectorAll('.button-row')).filter((r) => r.offsetParent).flatMap((r) => Array.from(r.children).filter((b) => b.offsetParent && b.getBoundingClientRect().right > r.getBoundingClientRect().right + 1).map((b) => b.textContent.trim())));
    if (past.length) out.operator.push(`leagues ${w}: ${past.join(', ')}`);
  }
  await p.goto(BASE + 'operator.html');
  await p.waitForSelector('.op-league', { timeout: 30000 });
  for (const w of [320, 375]) {
    await p.setViewportSize({ width: w, height: 844 });
    await wide('operator', w);
    const past = await p.evaluate(() => Array.from(document.querySelectorAll('.op-list > *')).filter((el) => el.getBoundingClientRect().right > el.parentElement.getBoundingClientRect().right + 1).length);
    if (past) out.operator.push(`operator ${w}: ${past} cards`);
  }

  // Every box you type or pick in says what it is.
  out.noName = [];
  for (const page of ['history.html', 'log-game.html', 'settings.html', 'players.html', 'signin.html', 'polls.html', 'matchup.html']) {
    await p.goto(BASE + page);
    await p.waitForTimeout(900);
    out.noName.push(...await p.evaluate((name) => Array.from(document.querySelectorAll('input:not([type="hidden"]), select, textarea')).filter((el) => el.offsetParent && !el.labels.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')).map((el) => `${name}#${el.id}`), page));
  }
  await browser.close();
  verify('phone-fit', { ...out, errors }, { courtsButtons: 2, live: [], chips: [], modes: [], pageWide: [], strip: [], shareButton: true, operator: [], noName: [], errors: [] });
})().catch((e) => { console.error(e); process.exit(1); });
