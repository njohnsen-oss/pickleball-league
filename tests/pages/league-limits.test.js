// Phase 24 on the practice copy (?api=demo): an owner back on Free sees which
// league stayed open and picks another, a player past their plan sees the
// view-only note, and Pro Owner hands their league to Pat Player, who has to
// accept. Nothing leaves the test browser.
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForFunction(() => {
    const shown = (el) => Boolean(el && el.offsetParent);
    return shown(document.querySelector('#test-account-list .test-account')) || shown(document.getElementById('switch-test-btn'));
  }, null, { timeout: 30000 });
  if (await p.isVisible('#switch-test-btn')) await p.click('#switch-test-btn');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 20000 });
  const row = p.locator('#test-account-list .test-account', { hasText: label }).first();
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), row.locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

const badges = (p) => p.$$eval('#my-leagues .league-row', (rows) => rows
  .filter((r) => r.querySelector('.plan-closed'))
  .map((r) => r.querySelector('strong').textContent + ': ' + r.querySelector('.plan-closed').textContent).join(', '));
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: 'phase24-' + name + '.png', fullPage: true }); };

(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const seen = {};

  // Downgraded Owner: one open, two read-only, and a pick to make.
  await signInAs(p, 'Downgraded Owner');
  await p.waitForSelector('#pick-run', { timeout: 15000 });
  seen.closed = await badges(p);
  seen.picked = await p.$eval('#pick-run input:checked', (i) => i.value);
  await shot(p, 'pick');
  await p.waitForSelector('#this-league-closed', { state: 'visible', timeout: 15000 });
  seen.closedNote = /read-only: you run more leagues/.test(await p.textContent('#this-league-closed'));
  // Every page of a read-only league says so; nothing can be logged there.
  await p.goto(BASE + 'index.html');
  await p.waitForSelector('#league-closed', { timeout: 15000 });
  seen.strip = /read-only/.test(await p.textContent('#league-closed'));
  seen.refused = await p.evaluate(async () => {
    const session = await currentSessionToken();
    try { await apiPost('addPlayer', { name: 'Nia New', session }); return 'added'; } catch (err) { return err.message; }
  });
  await shot(p, 'strip');
  // They keep the first league instead.
  await p.goto(BASE + 'leagues.html');
  await p.waitForSelector('#pick-run', { timeout: 15000 });
  await p.check('#pick-run input[value="downgrade-one"]');
  await p.click('#pick-run .btn');
  await p.waitForFunction(() => /You can switch again on/.test(document.getElementById('pick-run').textContent), null, { timeout: 15000 });
  seen.closedAfter = await badges(p);
  seen.locked = await p.$$eval('#pick-run input', (list) => list.every((i) => i.disabled));
  await p.goto(BASE + 'index.html');
  await p.waitForFunction(() => document.body.classList.contains('plan-free') && !document.body.classList.contains('league-read-only'), null, { timeout: 15000 });
  seen.stripGone = (await p.locator('#league-closed').count()) === 0;

  // Downgraded Player: both leagues are open, but games only in one.
  await signInAs(p, 'Downgraded Player');
  await p.waitForSelector('#pick-play', { timeout: 15000 });
  seen.viewOnly = await badges(p);

  // Pro Owner offers the league to Pat; nothing changes until Pat accepts.
  await signInAs(p, 'Pro Owner');
  await p.waitForSelector('#handover', { state: 'visible', timeout: 15000 });
  await p.selectOption('#handover-to', { label: 'Pat Player' });
  seen.what = await p.textContent('#handover-what');
  await shot(p, 'handover');
  await p.click('#handover-btn');
  await p.waitForFunction(() => /Offered to Pat Player/.test(document.getElementById('handover-note').textContent), null, { timeout: 15000 });
  seen.stillOwner = (await p.textContent('#my-leagues')).includes('Owner');
  await p.click('#handover-back-btn');
  await p.waitForSelector('#handover-form', { state: 'visible', timeout: 15000 });
  await p.selectOption('#handover-to', { label: 'Pat Player' });
  await p.click('#handover-btn');
  await p.waitForFunction(() => /Offered to Pat Player/.test(document.getElementById('handover-note').textContent), null, { timeout: 15000 });

  await signInAs(p, 'Pat Player');
  await p.waitForSelector('.offer-card', { timeout: 15000 });
  seen.offer = await p.textContent('.offer-card h2');
  await shot(p, 'offer');
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.click('.offer-card .btn:not(.secondary)')]);
  await p.waitForFunction(() => /You’re the owner here/.test(document.getElementById('this-league-plan-note').textContent), null, { timeout: 15000 });
  seen.newPlan = await p.textContent('#this-league-plan');
  await signInAs(p, 'Pro Owner');
  await p.waitForFunction(() => /You’re an admin here/.test(document.getElementById('this-league-plan-note').textContent), null, { timeout: 15000 });
  seen.oldOwner = await p.textContent('#this-league-plan-note');

  // The founding league (requests with no league named) has the handover too, and
  // says it stays on Club. Its owner has nobody else in it here.
  await signInAs(p, 'Test Operator');
  await p.waitForSelector('#handover', { state: 'visible', timeout: 15000 });
  seen.freightwise = await p.textContent('#handover-note');

  seen.errors = errors;
  verify('league-limits page', seen, {
    closed: 'Downgrade One: Read-only, Downgrade Two: Read-only',
    picked: 'downgrade-three',
    closedNote: true,
    strip: true,
    refused: 'This league is read-only until its owner upgrades again.',
    closedAfter: 'Downgrade Two: Read-only, Downgrade Three: Read-only',
    locked: true,
    stripGone: true,
    viewOnly: 'Pro Practice League: View only',
    what: 'Pat Player becomes the owner and you stay on as an admin. The league moves from Pro to Free, so what Pro adds is paused until its owner upgrades. Nothing is deleted. Admin roles are on Pro and up, so yours is paused there.',
    stillOwner: true,
    offer: 'Pro Owner wants to hand you Pro Practice League',
    newPlan: 'Free',
    oldOwner: 'From the owner’s plan. You’re an admin here. Your role is paused on this plan.',
    freightwise: 'Nobody else is in this league with an account yet. Share the invite code first.',
    errors: [],
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
