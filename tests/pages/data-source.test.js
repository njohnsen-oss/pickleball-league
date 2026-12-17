const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.route('https://tgrolwvczrxyaywkvhmn.supabase.co/**', (r) => r.abort());
  await ctx.route('https://example.test/**', (r) => r.abort());
  const p = await ctx.newPage();
  await p.goto('http://localhost:8765/index.html?api=' + encodeURIComponent('https://example.test/exec'));
  await p.waitForSelector('.data-source-note');
  const before = await p.evaluate(() => [localStorage.getItem('pickleballApiUrl'), localStorage.setItem('pickleballCache:getLeagueName:', '{"name":"TEST · X"}')]);
  await p.click('#use-live-league');
  await p.waitForLoadState('load'); await p.waitForTimeout(800);
  const after = await p.evaluate(() => ({ api: localStorage.getItem('pickleballApiUrl'), cacheKeys: Object.keys(localStorage).filter((k) => k.startsWith('pickleballCache:')).length, note: Boolean(document.querySelector('.data-source-note')), search: location.search }));
  verify('data-source', { before: before[0], after }, {
    before: 'https://example.test/exec', // ?api= switched this phone to the other league
    after: { api: null, cacheKeys: 0, note: false, search: '' }, // "Use the live league" undid it all
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
