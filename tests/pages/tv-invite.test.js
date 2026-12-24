// Phase 25: the league's invite on the TV (live-view.html), beside "Follow
// on your phone". On the waiting screen, with a bracket up, and during a
// game, at TV, laptop and phone sizes, checks that
//   - it shows only while the backend hands a code over, follows a new code
//     and goes away by itself;
//   - it opens the join page for that code, and "Follow" still opens the TV
//     page, in the same place and size as without the invite;
//   - neither code covers anything, spills out, or crowds the game;
//   - an older backend without it shows the board as before.
// SHOTS_DIR=<folder> saves a picture of each.
const fs = require('fs');
const path = require('path');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { readQr } = require('../helpers/read-qr');
const E = require('../../js/live-score.js');
const { createBracketFrom } = require('../../js/bracket-engine.js');

const SHOTS_DIR = process.env.SHOTS_DIR || '';
const DEFAULT_API = /^https:\/\/tgrolwvczrxyaywkvhmn\.supabase\.co\/functions\/v1\/league/;
const SIZES = [
  { name: 'tv-1080p', width: 1920, height: 1080, tv: true },
  { name: 'tv-720p', width: 1280, height: 720, tv: true },
  { name: 'tv-4k', width: 3840, height: 2160, tv: true },
  { name: 'tv-browser-960', width: 960, height: 540, tv: true },
  { name: 'laptop-1366', width: 1366, height: 768, tv: true },
  { name: 'screen-4x3', width: 1024, height: 768, tv: true },
  { name: 'phone-landscape', width: 844, height: 390 },
  { name: 'phone-portrait', width: 390, height: 844 },
];

const setup = { format: 'Doubles', sideA: ['Riley Brooks', 'Quinn Avery'], sideB: ['Morgan Ellis', 'Casey Rowe'], firstServingSide: 'A', target: 11, startedAt: Date.now() - 6 * 60 * 1000 };
const events = Array.from({ length: 9 }, (_, i) => ({ result: i % 3 === 2 ? 'Fault' : 'Point', at: (i + 1) * 6000 }));
if (E.replayLiveGame(setup, events).over) throw new Error('the made-up game should still be on');
const LIVE = { live: { requestId: 'tv-invite', setup, events }, version: 'v-live', updatedAt: new Date().toISOString() };
const IDLE = { live: null, version: 'none' };

// The biggest brackets there are: 16 teams, and a round robin of 12.
const teams = ['Ace', 'Baseline', 'Court', 'Dink', 'Eastside', 'Fault', 'Game', 'High', 'Inside', 'Jester', 'Kitchen', 'Lob', 'Middle', 'Net', 'Out', 'Poach'];
const entrants = teams.map((t, i) => ({ players: [t + ' One', t + ' Two'], name: i % 3 ? '' : t + ' Bandits', color: '#4fc3f7', rating: 1100 - i }));
const tree = createBracketFrom({ name: 'Winter Cup', format: 'single' }, entrants);
const table = createBracketFrom({ name: 'Round Robin Cup', format: 'roundrobin' }, entrants.slice(0, 12));

let now = { live: IDLE, code: null, bracket: null, old: false };
async function backend(route) {
  const url = new URL(route.request().url());
  const action = url.searchParams.get('action');
  let body = {};
  if (action === 'getLive') {
    const since = url.searchParams.get('since');
    if (since === now.live.version) await new Promise((r) => setTimeout(r, 1200));
    body = now.live;
  } else if (action === 'getLeagueName') body = { name: 'Pickleballers Test League' };
  else if (action === 'getTvInvite') body = now.old ? { error: 'Unknown action: getTvInvite' } : { code: now.code };
  else if (action === 'getBrackets') body = { brackets: now.bracket ? [{ id: 'b1', status: 'active', updatedAt: new Date().toISOString() }] : [] };
  else if (action === 'getBracket') body = { id: 'b1', bracket: now.bracket };
  return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
}

// Runs in the page: where things are, and what touches what.
function measure() {
  const seen = (el) => Boolean(el && el.offsetParent && el.getBoundingClientRect().width > 0);
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const on = document.getElementById('tv').dataset.screen === 'live' ? 'live' : 'waiting';
  const join = document.getElementById(on === 'live' ? 'tv-join-live' : 'tv-join-wait');
  const follow = document.getElementById(on === 'live' ? 'tv-qr-live' : 'tv-qr-wait').parentElement;
  const out = { on, joinShown: seen(join), followShown: seen(follow), problems: [] };
  const cards = [];
  if (out.joinShown) { out.join = box(join); out.joinQr = box(join.querySelector('.tv-qr')); out.joinPath = join.querySelector('path').getAttribute('d'); out.joinText = join.innerText.replace(/\s+/g, ' ').trim(); cards.push(['the invite', join]); }
  if (out.followShown) { out.follow = box(follow); out.followQr = box(follow.querySelector('.tv-qr')); cards.push(['Follow on your phone', follow]); }
  const hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;
  const others = on === 'live'
    ? ['.tv-board', '.tv-court svg', '.tv-feed', '.tv-run-chip', '.tv-foot', '.tv-top']
    : ['#tv-waiting-title', '#tv-waiting-sub', '.tv-rally', '.tv-bk-head', '.tv-bk-m', '.tv-bk-table', '.tv-foot', '.tv-top'];
  cards.forEach(([name, el]) => {
    others.forEach((sel) => document.querySelectorAll(sel).forEach((o) => { if (seen(o) && hit(box(el), box(o))) out.problems.push(name + ' touches ' + sel); }));
    const b = box(el);
    if (b.l < 0 || b.r > window.innerWidth + 1) out.problems.push(name + ' runs off the side');
    if (el.scrollWidth > el.clientWidth + 2) out.problems.push(name + ' has text spilling out');
  });
  if (out.joinShown && out.followShown && hit(out.join, out.follow)) out.problems.push('the two codes touch');
  if (on === 'live' && out.joinShown && out.join.r > box(document.querySelector('.tv-side')).r + 1) out.problems.push('the invite is wider than its column');
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) out.problems.push('the page scrolls sideways');
  out.fits = doc.scrollHeight <= window.innerHeight + 1;
  const parts = { board: '.tv-board', court: '.tv-court', feed: '.tv-feed' };
  out.matches = [...document.querySelectorAll('.tv-bk-m')].map((m) => { const r = m.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); }).join(' ');
  out.game = on === 'live' ? Object.fromEntries(Object.entries(parts).map(([k, s]) => [k, box(document.querySelector(s))])) : null;
  out.problems = [...new Set(out.problems)];
  return out;
}

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  const check = (name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
  if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });

  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: 'reduce' });
    await context.route(DEFAULT_API, backend);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${size.name}: ${e.message}`));
    const look = async (screen, withBracket) => {
      await page.goto('http://localhost:8765/live-view.html');
      await page.waitForFunction((s) => document.getElementById('tv').dataset.screen === s, screen, { timeout: 15000 });
      if (withBracket) await page.waitForSelector('.tv-bk-m', { timeout: 15000 });
      if (now.code) await page.waitForFunction(() => document.getElementById('tv').classList.contains('has-invite'), null, { timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(200);
      return page.evaluate(measure);
    };
    for (const [what, live, withBracket] of [['waiting', IDLE, null], ['bracket', IDLE, tree], ['round robin', IDLE, table], ['game', LIVE, null]]) {
      const screen = what === 'game' ? 'live' : 'waiting';
      now = { live, code: null, bracket: withBracket, old: false };
      const before = await look(screen, withBracket);
      now.code = 'ABC234';
      const after = await look(screen, withBracket);
      const drawn = after.joinPath;
      const matches = [before.matches, after.matches];
      [before, after].forEach((x) => { delete x.joinPath; delete x.matches; }); // too long to print
      // What was already so without the invite isn't its doing.
      const added = after.problems.filter((x) => !before.problems.includes(x));
      const label = `${size.name}, ${what}`;
      check(`${label}: off until there’s a code`, !before.joinShown, before);
      check(`${label}: nothing covered or crowded`, added.length === 0, { added, after });
      if (what === 'bracket') check(`${label}: the bracket keeps its place and size`, matches[0] === matches[1]);
      if (size.tv) {
        check(`${label}: fits the screen`, after.fits || !before.fits, after);
        check(`${label}: both codes show`, after.joinShown && after.followShown, after);
      }
      if (after.joinShown) {
        const link = new URL(readQr(drawn));
        check(`${label}: opens the join page`, link.pathname.endsWith('/leagues.html') && link.searchParams.get('join') === 'ABC234', link.href);
        check(`${label}: says what it is, with the code in letters`, /join the ?league ?ABC234/i.test(after.joinText), after.joinText);
        const side = after.joinQr.r - after.joinQr.l;
        check(`${label}: at least as big as the follow code`, !after.followShown || side >= after.followQr.r - after.followQr.l - 1, { side, follow: after.followQr });
      }
      if (after.followShown) {
        const w = (q) => q.r - q.l;
        check(`${label}: the follow code keeps its size`, before.followShown && Math.abs(w(before.followQr) - w(after.followQr)) <= 1, [before.followQr, after.followQr]);
      }
      if (what === 'game') check(`${label}: the game keeps its room`, JSON.stringify(before.game) === JSON.stringify(after.game), [before.game, after.game]);
      if (withBracket && after.followShown) check(`${label}: the follow code stays where it was`, Math.abs(before.follow.r - after.follow.r) <= 1 && Math.abs(before.follow.b - after.follow.b) <= 1, [before.follow, after.follow]);
      if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, `${size.name}-${what}.png`) });
    }
    await context.close();
  }

  // By itself: a new code, off again, offline (keeps what's up), and a
  // backend that doesn't have it.
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.route(DEFAULT_API, backend);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  now = { live: IDLE, code: 'AAA222', bracket: null, old: false };
  await page.goto('http://localhost:8765/live-view.html');
  const letters = () => page.evaluate(() => (document.getElementById('tv-join-wait').hidden ? '' : document.querySelector('#tv-join-wait .tv-join-code').textContent));
  const refresh = () => page.evaluate(() => refreshTvInvite());
  await page.waitForFunction(() => !document.getElementById('tv-join-wait').hidden, null, { timeout: 15000 });
  now.code = 'BBB333';
  await refresh();
  check('a new code reaches the TV', (await letters()) === 'BBB333', await letters());
  await context.setOffline(true);
  await page.evaluate(() => { window.fetch = () => Promise.reject(new TypeError('Failed to fetch')); });
  await refresh();
  check('offline, it stays up', (await letters()) === 'BBB333');
  await context.setOffline(false);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('tv-join-wait').hidden, null, { timeout: 15000 });
  now.code = null;
  await refresh();
  check('turned off, it leaves the TV', (await letters()) === '');
  now = { live: IDLE, code: 'CCC444', bracket: null, old: true };
  await page.reload();
  await page.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting', null, { timeout: 15000 });
  await refresh();
  check('an older backend: the board as before', (await letters()) === '' && (await page.isVisible('#tv-qr-wait svg')));
  now = { live: IDLE, code: 'DDD555', bracket: null, old: false };
  await page.goto('http://localhost:8765/live-view.html?try=1');
  await page.waitForTimeout(1500);
  check('the effects try-out never shows it', await page.evaluate(() => document.getElementById('tv-join-wait').hidden));

  report('tv-invite', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
