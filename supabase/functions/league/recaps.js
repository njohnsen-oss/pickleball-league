// Weekly and monthly recaps (Phase 27, plan Phase 6), for Pro and Club.
// The numbers come from the same engine as Wrapped (js/wrapped-core.js); this
// file picks the week or month, tells its story as cards, and words the
// notice. No storage and no network here: platform.js reads the games, keeps
// what's built in league.recaps and sends the notice.
//
// A week runs Monday to Sunday and is built on the Monday after it. A month
// is built on the 1st. Both go by the league's own clock.
//
// A card is plain data, the same shapes js/wrapped-cards.js draws for the
// year and the night, plus three pictures of its own: 'days' (a week of
// balls), 'calendar' (a month of balls) and 'change' (this one next to the
// one before). Wrapped's wording rule holds: no punctuation, and a new
// thought starts a new line.

// Not an ES module: it leaves its functions on globalThis.
import '../../../js/wrapped-core.js';

const W = globalThis.WrappedCore;

export const RECAP_KINDS = ['week', 'month'];
export const RECAP_MIN_GAMES = W.WRAPPED_MIN_NIGHT; // fewer games than this in a week or month: no recap
// Raise it when the cards change, so saved recaps are built again.
export const RECAP_VERSION = 1;

const DAY_MS = 24 * 60 * 60 * 1000;
const pad2 = (n) => String(n).padStart(2, '0');
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10); // a day kept as UTC midnight

// ---------- Which week, which month ----------

function dayIn(nowMs, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
}

// The last whole week and the last whole month by the league's clock, and
// whether today is the day each one comes out.
export function latestRecaps(nowMs, timeZone) {
  const today = dayIn(nowMs, timeZone);
  const at = Date.parse(today + 'T00:00:00Z');
  const sinceMonday = (new Date(at).getUTCDay() + 6) % 7;
  const [y, m, d] = today.split('-').map(Number);
  return [
    { kind: 'week', key: keyOf(at - (sinceMonday + 7) * DAY_MS), outToday: sinceMonday === 0 },
    { kind: 'month', key: m === 1 ? (y - 1) + '-12' : y + '-' + pad2(m - 1), outToday: d === 1 },
  ];
}

export function recapSpan(kind, key) {
  return kind === 'week' ? W.wrappedWeekSpan(key) : kind === 'month' ? W.wrappedMonthSpan(key) : null;
}

function spanBefore(span) {
  if (span.kind === 'week') return W.wrappedWeekSpan(keyOf(Date.parse(span.key + 'T00:00:00Z') - 7 * DAY_MS));
  const [y, m] = span.key.split('-').map(Number);
  return W.wrappedMonthSpan(m === 1 ? (y - 1) + '-12' : y + '-' + pad2(m - 1));
}

// ---------- Has anything in it changed? ----------

const inSpan = (g, span) => { const d = new Date(g.Date); return d >= span.start && d < span.end; };

// The games a recap is about: its own, and the week or month before it for
// comparing. Times are the league's wall clock.
export function recapGames(games, kind, key, timeZone) {
  const span = recapSpan(kind, key);
  if (!span) return null;
  const before = spanBefore(span);
  const local = W.wrappedWallClock(games, timeZone);
  return { span, before, now: local.filter((g) => inSpan(g, span)), was: local.filter((g) => inSpan(g, before)) };
}

// A short mark of those games. When a game is fixed, removed or added later,
// the mark no longer matches and the recap is built again. Ratings are left
// out: every new game nudges old rating changes a little.
export function recapMark(picked) {
  const text = JSON.stringify([RECAP_VERSION, picked.was.concat(picked.now).map((g) => [g.GameId, g.Date, g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2, Number(g.ScoreA), Number(g.ScoreB), Number(g.RallyCount) || 0])]);
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995) + (b >>> 15);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

// ---------- Cards of their own ----------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function eachDay(span) {
  const out = [];
  for (let d = new Date(span.start); d < span.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) out.push(d);
  return out;
}

// A player's week: a ball for every game, stacked on the day it was played.
function daysCard(s, p) {
  return { key: 'games', kind: 'days', kicker: 'Your week', head: `${W.wrappedCount(p.games, 'game')}\n${W.wrappedRecord(p.wins, p.games)} and ${p.margin ? W.wrappedSigned(p.margin) : 'even'}`,
    days: eachDay(s.span).map((d, i) => ({ label: WEEKDAYS[i], results: (p.days[W.wrappedDayKey(d)] || { results: [] }).results })),
    text: 'A ball for every game\nSolid when you won' };
}

// A month as a calendar, with a ball on every day that had games: the more
// games, the bigger the ball. For a player it's solid when they won at least
// half of that day; for the league it always is.
function calendarCard(s, p) {
  const byDay = {};
  if (p) Object.keys(p.days).forEach((k) => { byDay[k] = { games: p.days[k].games, on: p.days[k].wins * 2 >= p.days[k].games }; });
  else s.days.forEach((d) => { byDay[d.key] = { games: d.games, on: true }; });
  const most = Math.max(...Object.values(byDay).map((d) => d.games));
  const days = eachDay(s.span).map((d) => {
    const it = byDay[W.wrappedDayKey(d)];
    return it ? { day: d.getDate(), games: it.games, on: it.on, top: it.games === most } : { day: d.getDate() };
  });
  const played = Object.keys(byDay).length;
  const base = { key: 'games', kind: 'calendar', offset: (s.span.start.getDay() + 6) % 7, days };
  if (p) {
    return { ...base, kicker: `Your ${s.span.short}`, head: `${W.wrappedCount(p.games, 'game')} on ${W.wrappedCount(played, 'day')}\n${W.wrappedRecord(p.wins, p.games)} and ${p.margin ? W.wrappedSigned(p.margin) : 'even'}`,
      text: 'A bigger ball means more games\nSolid when you won at least half' };
  }
  const top = s.days.slice().sort((x, y) => y.games - x.games || x.date - y.date)[0];
  return { ...base, key: 'calendar', kicker: `The league played on ${W.wrappedCount(played, 'day')}`, head: `${W.wrappedCount(top.games, 'game')} on ${W.wrappedShortDate(top.date)}`, text: 'A bigger ball means more games' };
}

// `outOf` sets the length of a full bar: 100 for a share.
function changeRow(label, was, now, outOf) {
  const unit = outOf === 100 ? '%' : '';
  return { label, was, now, wasText: was.toLocaleString('en-US') + unit, nowText: now.toLocaleString('en-US') + unit, ...(outOf ? { outOf } : {}) };
}

// This week or month next to the one before, for a player who played both.
function playerChangeCard(s, prev, p) {
  const q = prev.players[p.name];
  if (!q || (p.games < 2 && q.games < 2)) return null;
  const pct = W.wrappedPct(p.wins, p.games);
  const old = W.wrappedPct(q.wins, q.games);
  const then = `the ${s.span.noun} before`;
  const wins = p.wins - q.wins;
  const more = p.games - q.games;
  let head;
  if (p.games >= 3 && q.games >= 3 && pct - old >= 5) head = `${pct}% won\nUp from ${old}%`;
  else if (wins > 0) head = `${W.wrappedCount(wins, 'more win')}\nthan ${then}`;
  else if (more > 0) head = `${W.wrappedCount(more, 'more game')}\nthan ${then}`;
  else if (wins === 0 && more === 0) head = `Just like ${then}`;
  else head = `${W.wrappedCount(p.wins, 'win')}\nafter ${q.wins} ${then}`;
  return { key: 'change', kind: 'change', kicker: 'How it stacks up', head,
    rows: [changeRow('Games', q.games, p.games), changeRow('Wins', q.wins, p.wins), changeRow('Won', old, pct, 100), changeRow('Points', q.points, p.points)], text: `The thin bar is ${then}` };
}

function leagueChangeCard(s, prev) {
  if (prev.games < RECAP_MIN_GAMES) return null;
  const then = `the ${s.span.noun} before`;
  const more = s.games - prev.games;
  return { key: 'change', kind: 'change', kicker: 'How it stacks up',
    head: more > 0 ? `${W.wrappedCount(more, 'more game')}\nthan ${then}` : more < 0 ? `${W.wrappedCount(-more, 'game')} fewer\nthan ${then}` : `As many games\nas ${then}`,
    rows: [changeRow('Games', prev.games, s.games), changeRow('Players', prev.roster.length, s.roster.length), changeRow('Points', prev.points, s.points), changeRow('Close games', prev.close, s.close)],
    text: `The thin bar is ${then}\nA close game is decided by 2 points or less` };
}

// Everyone with enough games, by the share they won.
function winRateCard(s, p) {
  const place = s.regulars.indexOf(p);
  if (place < 0 || s.regulars.length < 3) return null;
  const pct = W.wrappedPct(p.wins, p.games);
  const rows = W.wrappedTrimRows(s.regulars.map((r) => ({ name: r.name, label: s.short[r.name], value: r.wins / r.games, text: W.wrappedPct(r.wins, r.games) + '%' })), p.name, 9);
  return { key: 'winrate', kind: 'rank', kicker: 'Games won', rows, me: p.name, party: place === 0,
    head: place === 0 ? `${pct}%\nBest of the ${s.span.noun}` : `${pct}%\n${W.wrappedOrdinal(place + 1)} of ${s.regulars.length}`, text: `Everyone with ${s.minGames} games or more` };
}

function gridCard(s, p, nick) {
  const r = s.live ? s.live.players[p.name] : null;
  const cells = [['Games', String(p.games)], ['Record', W.wrappedRecord(p.wins, p.games)], ['Won', W.wrappedPct(p.wins, p.games) + '%'],
    ['Points', p.points.toLocaleString('en-US')], ['Plus/minus', W.wrappedSigned(p.margin)], ['Best run', String(p.best)],
    ['Days', String(Object.keys(p.days).length)], ['Partners', String(Object.keys(p.partners).length)],
    r && r.serves ? ['Serve points', String(r.points)] : ['Close wins', String(p.close.wins)]];
  return { key: 'grid', kind: 'grid', kicker: `Your ${s.span.noun} in numbers`, head: `${s.short[p.name]}\n${nick.title}`, cells };
}

// ---------- The stories ----------

const present = (cards) => cards.filter(Boolean);

function playerWeek(s, prev, p, nick) {
  const tapes = W.wrappedPlayerTapes(s, p);
  const ranks = W.wrappedBestRankCards(s, p);
  return present([
    W.wrappedTitleCard(s, p.name, nick),
    daysCard(s, p),
    playerChangeCard(s, prev, p),
    tapes.length ? W.wrappedTapeCard(s, tapes[0].tape, p.name) : W.wrappedYourScoresCard(s, p),
    ranks[0] || winRateCard(s, p),
    W.wrappedPartnerCard(s, p, 1),
    W.wrappedBestRunCard(p, 3),
    W.wrappedRatingShiftCard(s, p),
    gridCard(s, p, nick),
    W.wrappedEndCard(s, p.name),
  ]);
}

function playerMonth(s, prev, p, nick) {
  const tapes = W.wrappedPlayerTapes(s, p);
  return present([
    W.wrappedTitleCard(s, p.name, nick),
    calendarCard(s, p),
    playerChangeCard(s, prev, p),
    winRateCard(s, p),
    W.wrappedPartnerCard(s, p, 2),
    W.wrappedRivalsCard(s, p, 3),
    tapes.length ? W.wrappedTapeCard(s, tapes[0].tape, p.name) : W.wrappedYourScoresCard(s, p),
    W.wrappedBestRankCards(s, p)[0],
    W.wrappedBestRunCard(p, 3),
    W.wrappedBiggestDayCard(p),
    W.wrappedWhereYouWinCard(p),
    p.path.length >= 4 ? W.wrappedRatingPathCard(p) : W.wrappedRatingShiftCard(s, p),
    gridCard(s, p, nick),
    W.wrappedEndCard(s, p.name),
  ]);
}

function statCard(s) {
  return { key: 'games', kind: 'stat', kicker: s.span.kind === 'week' ? 'From Monday to Sunday the league played' : `In ${s.span.short} the league played`, big: { n: s.games }, unit: s.games === 1 ? 'game' : 'games',
    text: `${W.wrappedCount(s.roster.length, 'player')} and ${W.wrappedCount(s.points, 'point')}` };
}

function leagueWeek(s, prev, league) {
  const busiest = s.days.slice().sort((x, y) => y.games - x.games || x.date - y.date)[0];
  const byDay = {};
  s.days.forEach((d) => { byDay[d.key] = d.games; });
  const top = W.wrappedDayKey(busiest.date);
  return present([
    { key: 'title', kind: 'title', kicker: league || 'The league', name: s.span.short, persona: 'The whole week', icon: 'ball' },
    statCard(s),
    { key: 'busiest', kind: 'columns', kicker: 'Day by day', head: `${s.days.length === 1 ? `All ${s.games}` : W.wrappedCount(busiest.games, 'game')} on ${busiest.date.toLocaleDateString('en-US', { weekday: 'long' })}`,
      bars: eachDay(s.span).map((d, i) => ({ label: WEEKDAYS[i], value: byDay[W.wrappedDayKey(d)] || 0, on: W.wrappedDayKey(d) === top })), text: '' },
    leagueChangeCard(s, prev),
    W.wrappedBestRecordCard(s),
    W.wrappedMarginCard(s),
    W.wrappedBestGameCard(s),
    W.wrappedDuoCard(s, 2),
    W.wrappedClimberCard(s, 'League rating from Monday to Sunday', 2),
    W.wrappedHotStreakCard(s),
    W.wrappedCloseCard(s),
    W.wrappedEndCard(s, null),
  ]);
}

function leagueMonth(s, prev, league) {
  return present([
    { key: 'title', kind: 'title', kicker: league || 'The league', name: s.span.short, persona: 'The whole month', icon: 'ball' },
    statCard(s),
    calendarCard(s, null),
    leagueChangeCard(s, prev),
    W.wrappedMostGamesCard(s),
    W.wrappedBestRecordCard(s),
    W.wrappedMarginCard(s),
    W.wrappedDuoCard(s, 3),
    W.wrappedBestGameCard(s),
    W.wrappedRivalryCard(s),
    W.wrappedClimberCard(s, 'League rating from the first game to the last', 2),
    W.wrappedHotStreakCard(s),
    W.wrappedCloseCard(s),
    W.wrappedEndCard(s, null),
  ]);
}

// Everything the page needs for one week or month: a tile per player, each
// one's story, and the league's. null when no games were played in it.
// picked: from recapGames. rallies: { GameId: getGameRallies rows }.
export function buildRecap(picked, rallies, league) {
  if (!picked || !picked.now.length) return null;
  const s = W.wrappedAddRallies(W.wrappedStats(picked.now, picked.span), rallies || {});
  const prev = W.wrappedStats(picked.was, picked.before);
  const nicks = W.wrappedNicknames(s);
  const week = s.span.kind === 'week';
  const stories = {};
  s.roster.forEach((p) => { stories[p.name] = (week ? playerWeek : playerMonth)(s, prev, p, nicks[p.name]); });
  return {
    kind: s.span.kind, key: s.span.key, games: s.games, points: s.points,
    players: s.roster.map((p) => ({ name: p.name, short: s.short[p.name], games: p.games, wins: p.wins, losses: p.losses, nick: nicks[p.name] })),
    league: (week ? leagueWeek : leagueMonth)(s, prev, league),
    stories,
  };
}

export function liveGameIds(picked) {
  return picked.now.filter((g) => Number(g.RallyCount) > 0).map((g) => String(g.GameId));
}

// ---------- The notice ----------

const monthName = (key) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 15)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

// One notice, even when a Monday is also the 1st. It reads like a sentence,
// with no periods (Phase 22b). `out`: [{ kind, key, games }] that came out.
export function recapMessage(out) {
  const month = out.find((r) => r.kind === 'month');
  const week = out.find((r) => r.kind === 'week');
  const first = month || week;
  const games = first.games + (first.games === 1 ? ' game' : ' games');
  const name = month && monthName(month.key);
  return {
    kind: 'recaps',
    title: month ? name + ' is wrapped' : 'Your week is wrapped',
    body: 'The league played ' + games + (month ? ' in ' + name : ' last week')
      + (month && week ? ' and your recaps of the month and last week are ready' : ' and your recap is ready'),
    url: 'wrapped.html?' + first.kind + '=' + first.key,
    tag: 'recap-' + first.kind + '-' + first.key,
    ttl: 12 * 60 * 60,
  };
}
