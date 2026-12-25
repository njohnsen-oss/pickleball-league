// The league's invite (Phase 25, js/invite.js): the join link, the QR code
// (read back square by square, so what a phone would open is really checked),
// and the code kept for after signing in. Also the TV's "Follow on your
// phone" link, which has to name any league but the founding one.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { readQr } = require('../helpers/read-qr');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const LIVE = 'https://live.example.test/league';
const TEST = 'https://test.example.test/functions/v1/league';
let checks = 0;
const same = (got, want, what) => { assert.deepStrictEqual(got, want, what); checks += 1; };

function page({ api = LIVE, href = 'https://site.example.test/pickleball-league/live-view.html?x=1#y', league = '' } = {}) {
  const saved = {};
  const clock = { now: Date.parse('2026-12-24T18:00:00Z') };
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])); } static now() { return clock.now; } }
  const ctx = vm.createContext({
    URL, URLSearchParams, Date: FakeDate, JSON, Math, console,
    window: { location: new URL(href) },
    localStorage: { getItem: (k) => (k in saved ? saved[k] : null), setItem: (k, v) => { saved[k] = String(v); }, removeItem: (k) => { delete saved[k]; } },
    APPS_SCRIPT_URL: api, DEFAULT_API_URL: LIVE, DEFAULT_LEAGUE_SLUG: 'freightwise',
    currentLeagueSlug: () => league, isDefaultLeague: () => !league || league === 'freightwise',
  });
  vm.runInContext(read('js/vendor/qrcode.min.js') + '\n' + read('js/invite.js'), ctx);
  // Just the link function from the TV's drawing file.
  vm.runInContext(/function liveViewUrl\(\) \{[\s\S]*?\n\}/.exec(read('js/live-render.js'))[0], ctx);
  vm.runInContext(/function qrSvg\([\s\S]*?\n\}/.exec(read('js/live-render.js'))[0], ctx);
  return { run: (code) => vm.runInContext(code, ctx), clock, saved };
}

// 1. The link.
const live = page();
same(live.run("inviteLink('ABC234')"), 'https://site.example.test/pickleball-league/leagues.html?join=ABC234', 'live link: just the code');
same(live.run("inviteLink(' abc-234 ')"), 'https://site.example.test/pickleball-league/leagues.html?join=ABC234', 'typed loosely');
const test = page({ api: TEST });
same(new URL(test.run("inviteLink('ABC234')")).searchParams.get('api'), TEST, 'a TEST link says where it lives');

// 2. The QR code opens exactly that link, for many codes and both backends.
const pathOf = (svg) => / d="([^"]+)"/.exec(svg)[1];
for (const p of [live, test, page({ api: 'demo', href: 'https://raw.example.test/' + 'a'.repeat(90) + '/live-view.html' })]) {
  for (const code of ['ABC234', 'ZZZZZZ', '222222', 'H7KQ9M']) {
    const link = p.run(`inviteLink('${code}')`);
    same(readQr(pathOf(p.run(`inviteQrSvg('${code}')`))), link, 'the QR code opens ' + link);
  }
}
const svg = live.run("inviteQrSvg('ABC234', 'Join <Net> & \"Dink\"')");
same(/aria-label="([^"]*)"/.exec(svg)[1], 'Join Net  Dink', 'a league name can’t break out of the label');
same(/fill="#FFFFFF"/.test(svg) && /fill="#0A0A0C"/.test(svg), true, 'dark on white, so any phone reads it');

// 3. The code kept while someone signs in: a day, per data source.
live.run("savePendingJoin('abc234')");
same(live.run('pendingJoin()'), 'ABC234', 'kept');
live.clock.now += 23 * 3600 * 1000;
same(live.run('pendingJoin()'), 'ABC234', 'still there 23 hours on');
live.clock.now += 2 * 3600 * 1000;
same(live.run('pendingJoin()'), '', 'gone after a day');
live.run("savePendingJoin('ABC234')");
live.run("savePendingJoin('')");
same(live.run('pendingJoin()'), '', 'cleared');

// 4. "Follow on your phone": the link names its league, the founding league too, or the
// phone would open whichever league it looked at last.
same(live.run('liveViewUrl()'), 'https://site.example.test/pickleball-league/live-view.html?api=' + encodeURIComponent(LIVE) + '&league=freightwise', 'the founding league is named');
const other = page({ league: 'tuesday-dinkers' });
same(new URL(other.run('liveViewUrl()')).searchParams.get('league'), 'tuesday-dinkers', 'another league is named');
same(readQr(pathOf(other.run('qrSvg(liveViewUrl())'))), other.run('liveViewUrl()'), 'and its QR code opens it');

console.log(`PASS invite: ${checks} checks`);
