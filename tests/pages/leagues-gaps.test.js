// Phase 25 on the practice copy (?api=demo, the real league backend running
// in the page): arriving with an invite, the trial's last days, the invite's
// QR code and switches, picking a web address and time zone, archiving,
// deleting and bringing back a league, the activity list, and the plan
// switcher's reasons, last days, search and deleted leagues.
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { readQr } = require('../helpers/read-qr');

const BASE = 'http://localhost:8765/';
const R = [];
const check = (name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const T = { timeout: 20000 };

async function ready(p) {
  await p.waitForFunction(() => {
    const shown = (el) => Boolean(el && el.offsetParent);
    return shown(document.querySelector('#test-account-list .test-account')) || shown(document.getElementById('switch-test-btn'));
  }, null, T);
}

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
  await ready(p);
  if (await p.isVisible('#switch-test-btn')) await p.click('#switch-test-btn');
  const row = p.locator('#test-account-list .test-account', { hasText: label }).first();
  await Promise.all([p.waitForEvent('load', T), row.locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', T);
  await p.waitForSelector('#this-league-name:not(:empty)', T);
}

const status = (p) => p.textContent('#leagues-status');
const says = (p, re) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById('leagues-status').textContent), re.source, T);
const reloaded = async (p, act) => { await Promise.all([p.waitForEvent('load', T), act()]); await p.waitForSelector('#you-name:not(:empty)', T); };
const pathOf = (p, sel) => p.getAttribute(sel + ' path', 'd');

(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());

  // 1. An invite opened signed out says which league, and comes back to it.
  await p.goto(BASE + 'leagues.html?api=demo&join=PBTEST');
  await p.waitForSelector('#invited', { state: 'visible', timeout: 40000 });
  check('an invite says which league it’s for', /^Join Practice Pickleballers$/.test(await p.textContent('#invited-name')));
  await p.click('#invited a');
  await p.waitForSelector('#join-note', { state: 'visible', ...T });
  await p.fill('#signin-email', 'invited.person@example.com');
  await p.click('#send-code-btn');
  await p.waitForSelector('#code-step', { state: 'visible', ...T });
  await p.fill('#signin-code', '000000');
  await Promise.all([p.waitForURL(/leagues\.html\?join=PBTEST/, T), p.click('#verify-code-btn')]);
  await p.waitForSelector('#join-step', { state: 'visible', ...T });
  check('signing in leads back to joining it', /Joining Practice Pickleballers/.test(await p.textContent('#join-league-name')));
  await p.fill('#join-player', 'Ivy Invited');
  await reloaded(p, () => p.click('#join-league-btn'));
  await says(p, /You’re in Practice Pickleballers/);
  check('joined, and the address no longer asks to', !/join=/.test(p.url()), p.url());
  await p.goto(BASE + 'signin.html');
  await p.waitForSelector('#account-step', { state: 'visible', ...T });
  await p.waitForTimeout(500);
  check('the sign-in page stays put once that’s done', /signin\.html/.test(p.url()), p.url());

  // 2. A trial with two days left: a card on Leagues, a strip elsewhere.
  await signInAs(p, 'Trial Owner');
  check('trial card', /It ends \w+/.test(await p.textContent('#trial-ending h2')) && /on Free/.test(await p.textContent('#trial-ending')));
  await p.goto(BASE + 'index.html');
  await p.waitForSelector('.league-notice', T);
  check('trial strip on the leaderboard', /Your Pro trial ends .*nothing is deleted/.test(await p.textContent('.league-notice')));

  // 3. The invite: its QR code, off, on, a new code, and the TV switch.
  await p.goto(BASE + 'leagues.html');
  await p.waitForSelector('#invite-qr svg', T);
  const code = await p.textContent('#invite-code');
  const link = new URL(readQr(await pathOf(p, '#invite-qr')));
  check('the QR code opens the join page with this code', link.pathname.endsWith('/leagues.html') && link.searchParams.get('join') === code && link.searchParams.get('api') === 'demo', link.href);
  const tvCode = () => p.evaluate(() => apiGet('getTvInvite').then((r) => r.code));
  check('the TV gets nothing until it’s switched on', (await tvCode()) === null && !(await p.isChecked('#tv-invite')));
  await p.check('#tv-invite');
  await says(p, /shows the invite within a minute/);
  check('then it gets the code', (await tvCode()) === code);
  await p.uncheck('#invite-on');
  await says(p, /The invite is off/);
  check('invite off: no QR code, no link, nothing for the TV', !(await p.isVisible('#invite-qr')) && !(await p.isVisible('#copy-invite-btn')) && (await p.isDisabled('#tv-invite')) && (await tvCode()) === null);
  const refused = await p.evaluate((c) => apiPost('previewInvite', { code: c, league: '' }).then(() => '', (e) => e.message), code);
  check('and the code is refused', /turned off/.test(refused), refused);
  await p.check('#invite-on');
  await says(p, /works again/);
  await p.click('#new-invite-btn');
  await p.waitForFunction((old) => document.getElementById('invite-code').textContent !== old, code, T);
  const fresh = await p.textContent('#invite-code');
  check('a new code changes the QR code and the TV', new URL(readQr(await pathOf(p, '#invite-qr'))).searchParams.get('join') === fresh && (await tvCode()) === fresh);
  const [picture] = await Promise.all([p.waitForEvent('download', T), p.click('#save-invite-btn')]);
  check('the QR code saves as a picture', /^join-.*\.png$/.test(picture.suggestedFilename()), picture.suggestedFilename());

  // 4. Time zone, and the full list behind "More time zones".
  await p.selectOption('#league-time-zone', 'America/Denver');
  await says(p, /goes by Mountain/);
  const shortList = await p.locator('#league-time-zone option').count();
  await p.selectOption('#league-time-zone', 'more');
  await p.waitForFunction(() => document.querySelectorAll('#league-time-zone option').length > 100, null, T);
  check('the full time zone list opens, keeping the pick', shortList < 12 && (await p.inputValue('#league-time-zone')) === 'America/Denver');

  // 5. A new league: the address fills itself in, a taken one gets a free
  // one offered, and both picks stick.
  await p.fill('#new-league-name', 'Tuesday Dinkers!');
  await p.waitForFunction(() => document.getElementById('new-league-slug').value === 'tuesday-dinkers', null, T);
  await p.fill('#new-league-slug', 'freightwise');
  await p.waitForSelector('#use-suggestion', T);
  check('a taken address offers a free one', /freightwise is taken/.test(await p.textContent('#new-league-slug-note')));
  await p.fill('#new-league-slug', 'tues-dink');
  await p.waitForFunction(() => /\?league=tues-dink/.test(document.getElementById('new-league-slug-note').textContent), null, T);
  await p.selectOption('#new-league-zone', 'America/Phoenix');
  await reloaded(p, () => p.click('#create-league-btn'));
  await says(p, /Tuesday Dinkers! is ready/);
  await p.waitForSelector('#league-address:not(:empty)', T);
  check('its address and time zone are the ones picked', /\?league=tues-dink$/.test(await p.textContent('#league-address')) && (await p.inputValue('#league-time-zone')) === 'America/Phoenix', await p.textContent('#league-address'));

  // 6. Activity.
  await p.evaluate(() => apiPost('addPlayer', { passcode: MEMBER_CREDENTIAL, name: 'Avery Added' }));
  await p.click('#activity summary');
  await p.waitForSelector('#activity-list li', T);
  const lines = await p.locator('#activity-list li').allTextContents();
  check('activity: newest first, with who did it', /Avery Added/.test(lines[0]) && /Trial Owner/.test(lines[0]) && lines.length >= 2, lines);

  // 7. Archive, open again, delete by name, bring back.
  await p.click('#close-league summary');
  await reloaded(p, () => p.click('#archive-btn'));
  await says(p, /is archived/);
  check('archived: a badge, and the TV invite is off limits', /Archived/.test(await p.textContent('#my-leagues .current')) && /archived this league/.test(await p.textContent('#this-league-closed')) && (await p.isDisabled('#tv-invite')));
  await p.goto(BASE + 'index.html');
  await p.waitForSelector('#league-closed', T);
  check('every page says it’s archived', /archived this league/.test(await p.textContent('#league-closed')));
  await p.goto(BASE + 'leagues.html');
  await p.waitForSelector('#invite-code:not(:empty)', T);
  await p.click('#close-league summary');
  await reloaded(p, () => p.click('#archive-btn'));
  await says(p, /is open again/);
  await p.waitForSelector('#invite-code:not(:empty)', T);
  await p.click('#close-league summary');
  await p.fill('#delete-name', 'Tuesday Dinker');
  check('a wrong name can’t delete', await p.isDisabled('#delete-league-btn'));
  await p.fill('#delete-name', ' tuesday dinkers! ');
  await reloaded(p, () => p.click('#delete-league-btn'));
  await says(p, /is deleted. You can bring it back for 30 days/);
  check('gone from the list, waiting under Recently deleted', !/Tuesday Dinkers/.test(await p.textContent('#my-leagues')) && /Tuesday Dinkers!.*bring it back until/.test(await p.textContent('#deleted-list')));
  await reloaded(p, () => p.click('#deleted-list button'));
  await says(p, /is back, with everything in it/);
  const names = await p.evaluate(() => apiGet('getLeaderboard').then((l) => JSON.stringify(l)));
  check('and it’s all there', /Avery Added/.test(names), names.slice(0, 200));

  // 8. The founding league can't be closed, whoever owns it.
  await signInAs(p, 'Test Operator');
  await p.waitForSelector('#manage-league', { state: 'visible', ...T });
  const founding = await p.evaluate(async () => {
    const ask = (action, more) => apiPost(action, more || {}).then(() => 'done', (e) => e.message);
    return { archive: await ask('archiveLeague'), del: await ask('deleteLeague', { confirmName: 'Practice Pickleballers' }) };
  });
  check('the founding league: no close section, and refused if asked anyway', !(await p.isVisible('#close-league')) && /founding league/.test(founding.archive) && /founding league/.test(founding.del), founding);

  // 9. The plan switcher: a reason and last day, search, deleted leagues.
  await p.click('#operator-link');
  await p.waitForSelector('select[aria-label="Comp plan for Free Owner"]', T);
  const opSays = (re) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById('op-status').textContent), re.source, T);
  await p.selectOption('select[aria-label="Comp plan for Free Owner"]', 'pro');
  await opSays(/Free Owner: plan saved/);
  await p.fill('input[aria-label="Reason for Free Owner"]', 'Helping us test');
  await p.fill('input[aria-label="Last day for Free Owner"]', '2099-01-31');
  await p.click('button[aria-label="Save the reason and last day for Free Owner"]');
  await opSays(/reason and last day saved/);
  const row = () => p.locator('#op-accounts .op-row', { hasText: 'Free Owner' }).textContent();
  check('a reason and last day are kept', /Helping us test · until Jan 31, 2099/.test(await row()), await row());
  await p.selectOption('select[aria-label="Comp plan for Free Owner"]', 'club');
  await opSays(/Free Owner: plan saved/);
  check('and stay when only the plan changes', /Helping us test · until Jan 31, 2099/.test(await row()), await row());
  check('the founding league has no end date to set', (await p.locator('input[aria-label="Last day for Practice Pickleballers"]').count()) === 0);
  await p.fill('#op-search', 'free.owner@');
  check('search finds an account and their league', (await p.locator('#op-accounts .op-row').count()) === 1 && /Free Practice League/.test(await p.textContent('#op-leagues')) && (await p.locator('#op-leagues .op-league').count()) === 1);
  await p.fill('#op-search', 'nobody at all');
  check('and says when nothing matches', /Nothing matches/.test(await p.textContent('#op-search-note')));
  await p.fill('#op-search', '');
  check('totals', /accounts \(.*\) and \d+ leagues/.test(await p.textContent('#op-totals')), await p.textContent('#op-totals'));

  // 10. Someone offered a league sees it on every page.
  await signInAs(p, 'Pro Owner');
  await p.waitForSelector('#handover-to', { state: 'visible', ...T });
  await p.selectOption('#handover-to', { label: 'Pat Player' });
  await p.click('#handover-btn');
  await says(p, /Offered to Pat Player/);
  await signInAs(p, 'Pat Player');
  await p.goto(BASE + 'history.html');
  await p.waitForSelector('.league-notice', T);
  check('an offered league shows on other pages', /Pro Owner wants to hand you Pro Practice League/.test(await p.textContent('.league-notice')));

  await p.goto(BASE + 'leagues.html');
  await ready(p);
  await p.waitForSelector('#this-league-name:not(:empty)', T);
  check('nothing runs past the edge of a phone', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

  report('leagues-gaps', R, errors);
  await b.close();
})().catch((e) => { console.error(e); console.error(JSON.stringify(R.filter((r) => !r.ok), null, 1)); process.exit(1); });
