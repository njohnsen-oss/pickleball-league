const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
(async () => {
  const b = await launch(); const ctx = await b.newContext(); const errors = []; const hits = [];
  const OLD = 'https://script.google.com/macros/s/AKfycby4AkdoS5sUBVfoRsmD1oiY-SwxYwbqsA3NgEvfsmVCDAK1oFNXjHRRm_6bjV-dA3QA/exec';
  await ctx.route('https://tgrolwvczrxyaywkvhmn.supabase.co/**', (r) => { const a = new URL(r.request().url()).searchParams.get('action'); hits.push(a); r.fulfill({ contentType: 'application/json', body: JSON.stringify(a === 'getLeagueName' ? { name: 'FreightWise Pickleballers' } : { players: [], games: [], leaderboard: [] }) }); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://localhost:8765/index.html'); await p.waitForTimeout(1500);
  const seen = { url: p.url(), hits: [...new Set(hits)], errors, stored: await p.evaluate(() => localStorage.getItem('pickleballApiUrl')) };
  // A phone that had the old Apps Script URL saved follows the league to Supabase.
  const old = await b.newContext(); const oldHits = [];
  await old.route('https://script.google.com/**', (r) => { oldHits.push('old'); r.abort(); });
  await old.route('https://tgrolwvczrxyaywkvhmn.supabase.co/**', (r) => { oldHits.push('new'); r.fulfill({ contentType: 'application/json', body: '{"players":[],"games":[],"leaderboard":[]}' }); });
  await old.addInitScript((u) => { if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i', 1); localStorage.setItem('pickleballApiUrl', u); } }, OLD);
  const op = await old.newPage(); await op.goto('http://localhost:8765/index.html'); await op.waitForTimeout(1500);
  seen.oldPhone = { backends: [...new Set(oldHits)], stored: await op.evaluate(() => localStorage.getItem('pickleballApiUrl')), note: Boolean(await op.$('.data-source-note')) };
  verify('default-api', seen, {
    url: 'http://localhost:8765/index.html',
    hits: (h) => ['getLeagueName', 'getLeaderboard', 'getGames'].every((a) => h.includes(a)), // no setup: uses the built-in league
    errors: [],
    stored: null,
    oldPhone: { backends: ['new'], stored: null, note: false }, // no "different data source" strip either
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
