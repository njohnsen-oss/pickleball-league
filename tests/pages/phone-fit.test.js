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

  // The practice copy's operator owns a league and can score: every page opens.
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: 'Test Operator' }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
  await p.goto(BASE + 'live-game.html');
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

  // Dark words on the lime, not white: the TV link's Copy button, and a
  // matchmaking game's second team.
  const words = (css) => p.evaluate((c) => { const el = document.querySelector(c); const n = (v) => (getComputedStyle(el)[v].match(/[\d.]+/g) || []).slice(0, 3).map(Number); const lum = (rgb) => { const f = rgb.map((x) => { const y = x / 255; return y <= 0.03928 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; }; const [a, b] = [lum(n('color')), lum(n('backgroundColor'))]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }, css);
  out.readable = [];
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('#live-tv-setup');
  await p.waitForSelector('#live-share-copy', { state: 'visible' });
  if ((await words('#live-share-copy')) < 4.5) out.readable.push('Copy on the TV link sheet');

  // Scoring: Undo, TV, Lineup and Discard fit in one screen, before the first
  // rally and after it, and "Undo" is never cut.
  out.scoring = [];
  await p.click('#live-share .live-share-card [data-close]');
  for (const n of ['Jamie Cole', 'Nate Jordan', 'Sam Price', 'Leah Hale']) {
    await p.click(`#live-player-grid .player-chip[data-player="${n}"]`);
    await p.waitForTimeout(350);
    if (await p.isVisible('#live-color-done')) { await p.click('#live-color-done'); await p.waitForTimeout(350); }
  }
  // The names in the line-up and on the color sheet can be read whole.
  out.cut = [];
  const cutWords = (css) => p.evaluate((c) => Array.from(document.querySelectorAll(c)).filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim()), css);
  await p.click('#live-color-chip-a');
  await p.waitForSelector('#live-color-swatches .live-swatch');
  await p.waitForTimeout(300);
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(100);
    const cut = [...await cutWords('.live-slot-name'), ...await cutWords('#live-color-swatches .live-swatch')];
    if (cut.length) out.cut.push(`line-up ${w}: ${cut.join(', ')}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('#live-color-done');
  await p.waitForTimeout(350);
  await p.click('#live-start');
  await p.waitForFunction(() => document.getElementById('live-point').offsetParent && !document.querySelector('.live-btn.on-hold'), null, { timeout: 15000 });
  for (const when of ['before the first rally', 'after one']) {
    if (when !== 'before the first rally') { await p.click('#live-point'); await p.waitForTimeout(400); }
    for (const w of WIDTHS) {
      await p.setViewportSize({ width: w, height: 844 });
      await p.waitForTimeout(100);
      await wide('scoring, ' + when, w);
      const past = await p.evaluate(() => { const row = document.querySelector('.live-bottom-row'); const edge = row.getBoundingClientRect().right + 1; const undo = document.querySelector('.live-undo-text b'); return Array.from(row.children).filter((el) => el.getBoundingClientRect().right > edge).map((el) => el.id).concat(undo.scrollWidth > document.querySelector('.live-undo-text').clientWidth + 1 ? ['Undo is cut'] : []); });
      if (past.length) out.scoring.push(`${w} ${when}: ${past.join(', ')}`);
    }
  }
  await p.setViewportSize({ width: 390, height: 844 });
  p.once('dialog', (d) => d.accept());
  await p.click('#live-discard');
  await p.waitForTimeout(500);

  await p.goto(BASE + 'brackets.html?new=1');
  await p.waitForSelector('#bk-create-view:not([hidden]) #bk-format button', { timeout: 30000 });
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(80);
    const cut = await cutWords('#bk-create-view .toggle-group button');
    if (cut.length) out.cut.push(`new bracket ${w}: ${cut.join(', ')}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });

  await p.goto(BASE + 'matchmaking.html');
  await p.waitForSelector('#mm-mode button', { timeout: 30000 });
  await p.click('#mm-all');
  await p.click('#mm-make');
  await p.waitForSelector('.mm-team.side-b .mm-av', { timeout: 15000 });
  await p.waitForTimeout(700);
  for (const side of ['a', 'b']) if ((await words(`.mm-team.side-${side} .mm-av`)) < 4.5) out.readable.push(`matchmaking, side ${side}`);
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(100);
    const cut = await p.evaluate(() => Array.from(document.querySelectorAll('#mm-mode button')).filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
    if (cut.length) out.modes.push(`${w}: ${cut.join(', ')}`);
    await wide('matchmaking', w);
  }

  // A finger (or the mouse) on a link that looks like a button keeps its words dark.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.hover('.mm-play');
  await p.waitForTimeout(300);
  if ((await words('.mm-play')) < 4.5) out.readable.push('Play live, touched');

  // The profile's four tiles stay on their card, also with a hundred wins.
  await p.goto(BASE + 'player.html?name=Jody%20Jarvis');
  await p.waitForFunction(() => /\d/.test((document.querySelector('.stat-tile .value') || {}).textContent || ''), null, { timeout: 30000 });
  out.tiles = [];
  for (const record of ['26-45', '102-88']) {
    await p.evaluate((r) => { document.getElementById('stat-record').textContent = r; }, record);
    for (const w of WIDTHS) {
      await p.setViewportSize({ width: w, height: 844 });
      await p.waitForTimeout(80);
      const past = await p.evaluate(() => { const card = document.querySelector('.stat-grid').getBoundingClientRect(); return Math.round(Math.max(...Array.from(document.querySelectorAll('.stat-tile')).map((t) => t.getBoundingClientRect().right)) - (card.right - 4)); });
      if (past > 0) out.tiles.push(`${record} at ${w}: ${past}px past the card's edge`);
      await wide('profile', w);
    }
  }

  await p.goto(BASE + 'live-view.html');
  await p.waitForSelector('.demo-note', { timeout: 30000 });
  await p.waitForTimeout(800);
  for (const w of WIDTHS) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(100);
    // Measured with the waiting ball at the far end of its track, which reaches
    // past the edge: an iPhone lets a finger push the page as far as that goes.
    await p.evaluate(() => { const a = document.querySelector('.tv-rally-x').getAnimations()[0]; if (!a) throw new Error('the waiting ball stands still'); a.pause(); a.currentTime = 1599; });
    await wide('live screen, waiting', w);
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

  await p.goto(BASE + 'leagues.html');
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
  await p.waitForTimeout(600);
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
  await p.goto(BASE + 'history.html');
  await p.click('[data-action="edit"]');
  await p.waitForSelector('.edit-card');
  out.noName.push(...await p.evaluate(() => Array.from(document.querySelectorAll('.edit-card input, .edit-card select')).filter((el) => el.offsetParent && !el.labels.length && !el.getAttribute('aria-label')).map((el) => 'history edit ' + el.className)));
  await browser.close();
  verify('phone-fit', { ...out, errors }, { courtsButtons: 2, live: [], chips: [], modes: [], pageWide: [], strip: [], shareButton: true, readable: [], cut: [], tiles: [], scoring: [], operator: [], noName: [], errors: [] });
})().catch((e) => { console.error(e); process.exit(1); });
