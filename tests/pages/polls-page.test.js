// Phase 20: "Who's playing?" polls on the practice copy (?api=demo), which
// runs the real league backend in the page with made-up leagues, test
// accounts and seeded polls. A player answers; an admin starts and cancels a
// poll; the leaderboard shows the strip. Nothing leaves the test browser.
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';
const PRO = 'pro-practice-league';

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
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

async function openPolls(p) {
  await p.goto(BASE + 'polls.html?league=' + PRO);
  await p.waitForSelector('#poll-list .poll-card', { timeout: 20000 });
}

(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const seen = {};

  // Pat Player: two open polls in the Pro league, no form to start one.
  await signInAs(p, 'Pat Player');
  await openPolls(p);
  seen.patCards = await p.locator('#poll-list .poll-card').count();
  seen.patFormHidden = !(await p.isVisible('#new-poll'));
  const first = p.locator('#poll-list .poll-card').first();
  seen.firstTime = await first.locator('.poll-time').textContent();
  seen.firstNote = await first.locator('.poll-note').textContent();
  seen.yesBefore = await first.locator('.poll-yes .poll-count').textContent();

  // Pat taps "I'll be there": the count and the names change.
  await first.locator('.poll-yes').click();
  await p.waitForFunction(() => {
    const c = document.querySelector('#poll-list .poll-card .poll-yes');
    return c && c.getAttribute('aria-pressed') === 'true';
  }, null, { timeout: 15000 });
  seen.yesAfter = await p.locator('#poll-list .poll-card').first().locator('.poll-yes .poll-count').textContent();
  seen.whoIn = await p.locator('#poll-list .poll-card').first().locator('.poll-who').innerText();
  seen.mine = await p.locator('#poll-list .poll-card').first().locator('.poll-mine').textContent();

  // Changing to "Can't make it".
  await p.locator('#poll-list .poll-card').first().locator('.poll-no').click();
  await p.waitForFunction(() => {
    const c = document.querySelector('#poll-list .poll-card .poll-no');
    return c && c.getAttribute('aria-pressed') === 'true';
  }, null, { timeout: 15000 });
  seen.countsChanged = [
    await p.locator('#poll-list .poll-card').first().locator('.poll-yes .poll-count').textContent(),
    await p.locator('#poll-list .poll-card').first().locator('.poll-no .poll-count').textContent(),
  ];

  // The leaderboard strip says Pat's answer.
  await p.goto(BASE + 'index.html');
  await p.waitForSelector('#poll-banner:not([hidden])', { timeout: 20000 });
  seen.banner = await p.locator('#poll-banner').innerText();

  // Pro Admin: starts a poll, sees it in the list, then cancels it.
  await signInAs(p, 'Pro Admin');
  await openPolls(p);
  seen.adminForm = await p.isVisible('#new-poll');
  const min = await p.getAttribute('#poll-date', 'min');
  const [y, m, d] = min.split('-').map(Number);
  const later = new Date(Date.UTC(y, m - 1, d + 3)).toISOString().slice(0, 10);
  await p.fill('#poll-date', later);
  await p.fill('#poll-start', '18:00');
  await p.selectOption('#poll-window', '60');
  await p.fill('#poll-note', 'Test court');
  seen.preview = await p.textContent('#poll-preview');
  await p.click('#send-poll-btn');
  await p.waitForFunction(() => /Saved/.test(document.getElementById('send-poll-result').textContent), null, { timeout: 15000 });
  seen.sendResult = await p.textContent('#send-poll-result');
  seen.adminCards = await p.locator('#poll-list .poll-card').count();
  const mine = p.locator('#poll-list .poll-card', { hasText: 'Test court' });
  seen.newPollTime = await mine.locator('.poll-time').textContent();
  await mine.locator('.poll-cancel').click();
  await p.waitForFunction(() => {
    const card = [...document.querySelectorAll('#poll-list .poll-card')].find((c) => /Test court/.test(c.textContent));
    return card && /Cancelled/.test(card.querySelector('.modal-kicker').textContent);
  }, null, { timeout: 15000 });
  seen.cancelledButtonsOff = await p.locator('#poll-list .poll-card', { hasText: 'Test court' }).locator('.poll-yes').isDisabled();

  // A past start time is refused with a plain message.
  await p.fill('#poll-date', min);
  await p.fill('#poll-start', '00:00');
  await p.click('#send-poll-btn');
  await p.waitForFunction(() => /already passed/.test(document.getElementById('polls-status').textContent), null, { timeout: 15000 });
  seen.pastRefused = true;

  seen.errors = errors;
  verify('polls-page', seen, {
    patCards: 2,
    patFormHidden: true,
    firstTime: '5:30 PM to 7:00 PM',
    firstNote: 'Practice poll: courts 3 and 4',
    yesBefore: '1',
    yesAfter: '2',
    whoIn: /In \(2\): Ari Admin, Pat Player/,
    mine: /You said you’ll be there/,
    countsChanged: ['1', '2'],
    banner: /Who’s playing .*You said you can’t make it/s,
    adminForm: true,
    preview: /6:00 PM to 7:00 PM/,
    sendResult: /Saved/,
    adminCards: 3,
    newPollTime: '6:00 PM to 7:00 PM',
    cancelledButtonsOff: true,
    pastRefused: true,
    errors: [],
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
