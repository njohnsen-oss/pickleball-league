// Phase 19: plans and roles on the practice copy (?api=demo), which runs the
// real league backend in the page with made-up leagues and test accounts.
// Signs in as test accounts, checks the plan gates and the operator's plan
// switcher. Nothing leaves the test browser.
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
  // Signed out the list shows at once; signed in, the Switch button does.
  // (A selector list would wait on the first match only, a hidden row.)
  await p.waitForFunction(() => {
    const shown = (el) => Boolean(el && el.offsetParent);
    return shown(document.querySelector('#test-account-list .test-account')) || shown(document.getElementById('switch-test-btn'));
  }, null, { timeout: 20000 });
  if (await p.isVisible('#switch-test-btn')) await p.click('#switch-test-btn');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 20000 });
  const row = p.locator('#test-account-list .test-account', { hasText: label }).first();
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), row.locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const seen = {};

  // Signed out: twelve test accounts to pick from.
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  seen.accounts = await p.locator('#test-account-list .test-account').count();
  seen.practiceStrip = await p.isVisible('.demo-note');

  // Free Owner: no live scoring, 12 players at most.
  await signInAs(p, 'Free Owner');
  seen.freePlan = await p.textContent('#you-plan');
  await p.goto(BASE + 'live-game.html');
  await p.waitForSelector('.upgrade-card', { timeout: 15000 });
  seen.liveCard = await p.textContent('.upgrade-card h2');
  seen.liveSetupHidden = !(await p.isVisible('#live-setup'));
  await p.goto(BASE + 'players.html');
  await p.waitForSelector('#name', { timeout: 15000 });
  const nameBox = p.locator('#name');
  const addBtn = p.locator('#add-btn');
  await nameBox.fill('Kai Free');
  await addBtn.click();
  await p.waitForFunction(() => /Added Kai Free/.test(document.body.innerText), null, { timeout: 15000 });
  await nameBox.fill('Lane Free');
  await addBtn.click();
  await p.waitForFunction(() => /12 players/.test(document.body.innerText), null, { timeout: 15000 });
  seen.capMessage = /the most a Free league can have/.test(await p.innerText('body'));

  // The operator gives Free Owner the Lite plan.
  await signInAs(p, 'Test Operator');
  await p.goto(BASE + 'operator.html');
  await p.waitForSelector('select[aria-label="Comp plan for Free Owner"]', { timeout: 15000 });
  await p.selectOption('select[aria-label="Comp plan for Free Owner"]', 'lite');
  await p.waitForFunction(() => /Free Owner: plan saved/.test(document.body.innerText), null, { timeout: 15000 });

  // Free Owner's league is Lite now: live scoring opens.
  await signInAs(p, 'Free Owner');
  seen.litePlan = await p.textContent('#you-plan');
  await p.goto(BASE + 'live-game.html');
  await p.waitForTimeout(2500);
  seen.liveCardAfter = await p.locator('.upgrade-card').count();

  // Pro Scorer: unlocked as a scorer by their role, no passcode.
  await signInAs(p, 'Pro Scorer');
  await p.goto(BASE + 'live-game.html');
  await p.waitForFunction(() => document.body.classList.contains('staff-unlocked'), null, { timeout: 15000 });
  seen.scorerUnlocked = await p.evaluate(() => document.body.classList.contains('scorer-unlocked'));

  seen.errors = errors;
  verify('plans-practice', seen, {
    accounts: 12,
    practiceStrip: true,
    freePlan: 'Free',
    liveCard: /Live scoring/,
    liveSetupHidden: true,
    capMessage: true,
    litePlan: 'Lite',
    liveCardAfter: 0,
    scorerUnlocked: true,
    errors: [],
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
