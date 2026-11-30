const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
(async () => {
  const b = await launch(); const ctx = await b.newContext(); const errors = []; const hits = [];
  await ctx.route('https://script.google.com/**', (r) => { const a = new URL(r.request().url()).searchParams.get('action'); hits.push(a); r.fulfill({ contentType: 'application/json', body: JSON.stringify(a === 'getLeagueName' ? { name: 'FreightWise Pickleballers' } : { players: [], games: [], leaderboard: [] }) }); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://localhost:8765/index.html'); await p.waitForTimeout(1500);
  const seen = { url: p.url(), hits: [...new Set(hits)], errors, stored: await p.evaluate(() => localStorage.getItem('pickleballApiUrl')) };
  verify('default-api', seen, {
    url: 'http://localhost:8765/index.html',
    hits: (h) => ['getLeagueName', 'getLeaderboard', 'getGames'].every((a) => h.includes(a)), // no setup: uses the built-in league
    errors: [],
    stored: null,
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
