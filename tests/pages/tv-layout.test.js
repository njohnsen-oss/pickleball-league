// TV live board layout: at common TV, laptop and phone sizes, with short and
// long names and one-, two- and double-digit scores, checks that
//   - each big score sits inside its team card, centered, clear of the player
//     names, the set team name and the "Serving" pill;
//   - the call in the middle ("10 – 10 – 2") fits its middle column and never
//     runs into the team cards on either side;
//   - the middle column's pills and win-chance bar stay inside it;
//   - player and team names stay inside their card, initials inside their circle;
//   - on a TV-shaped screen the whole board fits without scrolling.
// Boxes are measured on the drawn letters (not the CSS boxes), so a check
// fails only when ink really touches ink.
//
// The TV opens the plain link a real TV opens (the league's default backend).
// That address is answered here by a fake, so no request leaves the test.
// Screenshots: SHOTS_DIR=<folder> saves one PNG per size and game.
const fs = require('fs');
const path = require('path');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const E = require('../../js/live-score.js');

const SHOTS_DIR = process.env.SHOTS_DIR || (process.env.SHOTS === '1' ? 'tv-layout-shots' : '');
const DEFAULT_API = /^https:\/\/tgrolwvczrxyaywkvhmn\.supabase\.co\/functions\/v1\/league/;

const SIZES = [
  { name: 'tv-1080p', width: 1920, height: 1080, tv: true },
  { name: 'tv-720p', width: 1280, height: 720, tv: true },
  { name: 'tv-4k', width: 3840, height: 2160, tv: true },
  { name: 'tv-browser-960', width: 960, height: 540, tv: true }, // a 1080p TV's own browser often reports this
  { name: 'laptop-1366', width: 1366, height: 768, tv: true },
  { name: 'screen-4x3', width: 1024, height: 768, tv: true },
  { name: 'phone-landscape', width: 844, height: 390, tv: false, mobile: true },
  { name: 'phone-portrait', width: 390, height: 844, tv: false, mobile: true },
];

// Made-up names only.
const GAMES = [
  { name: 'start', setup: { format: 'Doubles', sideA: ['Ada Fox', 'Bo Lin'], sideB: ['Cy Ng', 'Di Wu'] }, to: [0, 0] },
  { name: 'midgame', setup: { format: 'Doubles', sideA: ['Riley Brooks', 'Quinn Avery'], sideB: ['Morgan Ellis', 'Casey Rowe'],
    teams: { A: { name: 'Net Results' }, B: { name: 'Dink Floyd' } } }, to: [7, 5] },
  { name: 'long-names', setup: { format: 'Doubles', sideA: ['Maximiliana Vandercastle', 'Bartholomew Okonkwo-Reyes'], sideB: ['Evangeline Fitzwilliam', 'Konstantin Abernathy'],
    teams: { A: { name: 'The Kitchen Sink Dinkers' }, B: { name: 'Third Shot Drop Squad' } } }, to: [9, 10] },
  { name: 'deuce-12-12', setup: { format: 'Doubles', sideA: ['Riley Brooks', 'Quinn Avery'], sideB: ['Evangeline Fitzwilliam', 'Konstantin Abernathy'],
    teams: { A: { name: 'Net Results' }, B: { name: 'Third Shot Drop Squad' } } }, to: [12, 12] },
  { name: 'singles-10-9', setup: { format: 'Singles', sideA: ['Bartholomew Okonkwo-Reyes'], sideB: ['Cy Ng'] }, to: [10, 9] },
];

// Taps (Point / Fault) that bring a fresh game to the wanted score, keeping it
// close so a 12-12 game is still going.
function eventsTo(setup, want) {
  const events = [];
  let t = 0;
  let s = E.replayLiveGame(setup, events);
  for (let i = 0; i < 400 && (s.scores.A < want[0] || s.scores.B < want[1]); i += 1) {
    const leftA = want[0] - s.scores.A, leftB = want[1] - s.scores.B;
    const side = leftA === 0 ? 'B' : leftB === 0 ? 'A' : leftA > leftB ? 'A' : leftB > leftA ? 'B' : s.servingSide;
    events.push({ result: s.servingSide === side ? 'Point' : 'Fault', at: (t += 6000) });
    s = E.replayLiveGame(setup, events);
  }
  if (s.scores.A !== want[0] || s.scores.B !== want[1] || s.over) throw new Error('could not build ' + want.join('-'));
  return { events, state: s };
}

const LOG_SHOTS = ['tv-1080p-long-names', 'tv-1080p-deuce-12-12', 'tv-720p-midgame', 'tv-browser-960-long-names', 'tv-4k-start', 'tv-1080p-start', 'tv-720p-long-names',
  'screen-4x3-long-names', 'phone-portrait-long-names', 'phone-landscape-deuce-12-12'];
let current = null;
async function backend(route) {
  const url = new URL(route.request().url());
  const action = url.searchParams.get('action');
  let body = {};
  if (action === 'getLive') {
    // Nothing new since the TV's last look: hold the long poll a moment, like the real one.
    if (url.searchParams.get('since') === current.version) await new Promise((r) => setTimeout(r, 1500));
    body = current;
  } else if (action === 'getLeagueName') body = { name: 'Pickleballers Test League' };
  return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
}

// Runs in the page: boxes of the drawn letters and of the parts around them.
function measure() {
  const box = (b) => ({ l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height });
  const rect = (el) => box(el.getBoundingClientRect());
  const canvas = document.createElement('canvas').getContext('2d');
  // Ink box of an element's text: left/right from the laid-out text, top/bottom
  // from the font's real glyph heights at the text's baseline.
  function ink(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rs = [...range.getClientRects()].filter((r) => r.width > 0);
    if (!rs.length) return null;
    const cs = getComputedStyle(el);
    canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    canvas.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
    const m = canvas.measureText(el.textContent);
    const line = rs[0];
    const content = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const baseline = line.top + (line.height - content) / 2 + m.fontBoundingBoxAscent;
    const l = Math.min(...rs.map((r) => r.left)), r = Math.max(...rs.map((r) => r.right));
    return { l, r, t: baseline - m.actualBoundingBoxAscent, b: baseline + m.actualBoundingBoxDescent, w: r - l, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent };
  }
  const overlap = (a, b) => !!a && !!b && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
  const inside = (a, b, tol = 1) => !!a && a.l >= b.l - tol && a.r <= b.r + tol && a.t >= b.t - tol && a.b <= b.b + tol;
  const visible = (el) => el && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
  const problems = [];
  const sides = {};
  const cards = {};
  for (const side of ['a', 'b']) {
    const team = document.getElementById('tv-team-' + side);
    const card = rect(team);
    cards[side] = card;
    const scoreEl = team.querySelector('.tv-score');
    const score = ink(scoreEl);
    const names = [...team.querySelectorAll('.tv-team-player, .tv-team-name')].map((el) => ({ el, ink: el.classList.contains('tv-team-name') ? ink(el) : rect(el) }));
    const pill = team.querySelector('.tv-serving');
    const pillBox = visible(pill) ? rect(pill) : null;
    const S = side.toUpperCase();
    if (!inside(score, card)) problems.push(`Team ${S} score spills out of its card`);
    names.forEach((n) => {
      if (overlap(score, n.ink)) problems.push(`Team ${S} score touches the name "${n.el.textContent}"`);
      if (!inside(n.ink, card)) problems.push(`Team ${S} name "${n.el.textContent}" spills out of its card`);
    });
    if (overlap(score, pillBox)) problems.push(`Team ${S} score touches the Serving pill`);
    team.querySelectorAll('.tv-av').forEach((av) => { if (!inside(ink(av), rect(av), 0.5)) problems.push(`Team ${S} initials "${av.textContent}" spill out of their circle`); });
    const offCenter = Math.abs((score.l + score.r) / 2 - (card.l + card.r) / 2) / card.w;
    if (offCenter > 0.02) problems.push(`Team ${S} score is ${(offCenter * 100).toFixed(1)}% off center`);
    sides[S] = { scorePx: Math.round(score.h), cardH: Math.round(card.h), offCenterPct: Math.round(offCenter * 1000) / 10 };
  }
  const center = rect(document.querySelector('.tv-center'));
  const call = ink(document.getElementById('tv-call'));
  if (!inside(call, center)) problems.push(`The call "${document.getElementById('tv-call').textContent}" is wider than the middle column`);
  ['a', 'b'].forEach((s) => { if (overlap(call, cards[s])) problems.push(`The call runs into team ${s.toUpperCase()}'s card`); });
  for (const id of ['tv-gamepoint', 'tv-caption', 'tv-chance']) {
    const el = document.getElementById(id);
    if (!visible(el)) continue;
    const b = id === 'tv-caption' ? ink(el) : rect(el);
    if (!inside(b, center)) problems.push(`#${id} is wider than the middle column`);
    ['a', 'b'].forEach((s) => { if (overlap(b, cards[s])) problems.push(`#${id} runs into team ${s.toUpperCase()}'s card`); });
  }
  const doc = document.documentElement;
  const scrollsSideways = doc.scrollWidth > window.innerWidth + 1;
  if (scrollsSideways) problems.push('The page scrolls sideways');
  return { problems, sides, callPx: call && Math.round(call.h), callW: call && Math.round(call.w), centerW: Math.round(center.w), fitsHeight: doc.scrollHeight <= window.innerHeight + 1 };
}

(async () => {
  const browser = await launch();
  const results = [];
  const errors = [];
  if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const built = GAMES.map((g) => {
    const setup = { firstServingSide: 'A', target: 11, startedAt: Date.now() - 9 * 60 * 1000, ...g.setup };
    const { events, state } = eventsTo(setup, g.to);
    return { ...g, call: state.call, snapshot: { live: { requestId: 'layout-' + g.name, setup, events }, version: 'v-' + g.name, updatedAt: new Date().toISOString() } };
  });

  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: !!size.mobile, hasTouch: !!size.mobile, reducedMotion: 'reduce' });
    await context.route(DEFAULT_API, backend);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${size.name}: ${e.message}`));
    for (const game of built) {
      current = game.snapshot;
      await page.goto('http://localhost:8765/live-view.html');
      await page.waitForFunction((v) => document.getElementById('tv').dataset.screen === 'live' && document.getElementById('tv-call').textContent.replace(/ – /g, '-') === v, game.call, { timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      const seen = await page.evaluate(measure);
      const label = `${size.name} ${size.width}x${size.height}, ${game.name} (${game.call})`;
      results.push({ name: label, ok: seen.problems.length === 0, detail: seen.problems });
      if (size.tv) results.push({ name: `${label}: board fits the screen`, ok: seen.fitsHeight, detail: 'page scrolls down' });
      if (process.env.LAYOUT_LOG) console.log(label, JSON.stringify(seen));
      if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, `${size.name}-${game.name}.png`) });
      // Temporary while previewing on GitHub: a few pictures printed into the log.
      if (process.env.SHOTS_LOG && LOG_SHOTS.includes(`${size.name}-${game.name}`)) {
        const jpg = await page.screenshot({ type: 'jpeg', quality: 60 });
        console.log(`SHOT ${size.name}-${game.name} ${jpg.toString('base64')}`);
      }
    }
    await context.close();
  }
  results.push({ name: 'no page errors', ok: errors.length === 0, detail: errors });
  report('tv-layout', results);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
