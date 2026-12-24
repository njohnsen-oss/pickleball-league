// Pickleballers Wrapped, the numbers (Phase 13, rebuilt in Phase 21).
// Works out a recap of any stretch of time (a "span": a year, a month, a week
// or one league night) from getGames, plus the rally logs of live-scored
// games when there are any. Pure functions only: no page, no network.
//
// Three places load this one file: the Wrapped page (years and nights), the
// tests, and the league function, which builds the weekly and monthly recaps
// with it (Phase 27, supabase/functions/league/recaps.js).
//
// Nothing here knows what a card looks like. A card is plain data with a
// `kind` ('balls', 'rank', 'tape', ...) and js/wrapped-cards.js draws it.

const WRAPPED_MIN_PAIR = 3;        // partners and opponents need this many games in a year
const WRAPPED_MIN_RIVALRY = 4;     // meetings before two players are a rivalry
const WRAPPED_MIN_STREAK = 3;      // the league's streak card needs at least this many
const WRAPPED_MIN_NIGHT = 3;       // games on one date before it counts as a league night

// ---------- Small words ----------

function wrappedDayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function wrappedShortDate(d) {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function wrappedTime(d) {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function wrappedPct(w, g) {
  return g > 0 ? Math.round((100 * w) / g) : 0;
}

function wrappedOrdinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function wrappedSigned(n) {
  const r = Math.round(n);
  return r > 0 ? '+' + r : r < 0 ? '−' + Math.abs(r) : '0';
}

function wrappedCount(n, one, many) {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many || one + 's'}`;
}

function wrappedRecord(w, g) {
  return `${w}–${g - w}`;
}

function wrappedDateRange(a, b) {
  return wrappedDayKey(a) === wrappedDayKey(b) ? wrappedShortDate(a) : `${wrappedShortDate(a)} to ${wrappedShortDate(b)}`;
}

// First names, with a last initial when two players share one ("Jared C").
function wrappedShortNames(names) {
  const parts = names.map((n) => String(n).trim().split(/\s+/));
  const tally = (list) => list.reduce((m, x) => { const k = x.toLowerCase(); m[k] = (m[k] || 0) + 1; return m; }, {});
  const firsts = tally(parts.map((p) => p[0]));
  const initial = (p) => (p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}` : p[0]);
  const initials = tally(parts.map(initial));
  const out = {};
  names.forEach((n, i) => {
    const p = parts[i];
    if (firsts[p[0].toLowerCase()] === 1) out[n] = p[0];
    else out[n] = initials[initial(p).toLowerCase()] === 1 ? initial(p) : String(n).trim();
  });
  return out;
}

// ---------- Spans: a year, a month, a week, or one league night ----------

// Games carry one exact moment; a recap goes by the clock on the league's
// wall, so everyone sees the same nights wherever their phone is. Returns
// copies whose Date is that wall-clock time ("2026-12-15T18:01:00").
const WRAPPED_TIME_ZONE = 'America/Chicago';

function wrappedWallClock(games, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: timeZone || WRAPPED_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (games || []).map((g) => {
    const d = new Date(g.Date);
    if (isNaN(d)) return g;
    const p = {};
    f.formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return { ...g, Date: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}` };
  });
}

function wrappedYearSpan(year) {
  return { kind: 'year', key: String(year), title: String(year), noun: 'year', year, start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1) };
}

function wrappedNightSpan(dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''));
  if (!m) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(start) || wrappedDayKey(start) !== dayKey) return null;
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  return { kind: 'night', key: dayKey, title: start.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).replace(',', ''), noun: 'night', start, end };
}

// Phase 27. A week runs Monday to Sunday and is named by its Monday.
function wrappedWeekSpan(mondayKey) {
  const night = wrappedNightSpan(mondayKey);
  if (!night || night.start.getDay() !== 1) return null;
  const { start } = night;
  const day = (n) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + n);
  // "Dec 14 to 20", or "Nov 30 to Dec 6" when it runs into the next month.
  const last = day(6).getMonth() === start.getMonth() ? String(day(6).getDate()) : wrappedShortDate(day(6));
  return { kind: 'week', key: mondayKey, title: `${wrappedShortDate(start)} to ${last}`, short: `${wrappedShortDate(start)}–${last}`, noun: 'week', start, end: day(7) };
}

// A month is named "2026-12".
function wrappedMonthSpan(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, 1);
  const short = start.toLocaleDateString('en-US', { month: 'long' });
  return { kind: 'month', key, title: `${short} ${m[1]}`, short, noun: 'month', start, end: new Date(start.getFullYear(), start.getMonth() + 1, 1) };
}

function wrappedSpan(spanOrYear) {
  return typeof spanOrYear === 'number' ? wrappedYearSpan(spanOrYear) : spanOrYear;
}

function wrappedGamesIn(games, span) {
  return (games || [])
    .map((g) => ({ g, d: new Date(g.Date) }))
    .filter((x) => !isNaN(x.d) && x.d >= span.start && x.d < span.end)
    .sort((x, y) => x.d - y.d);
}

// Years that have games, newest first.
function wrappedYears(games) {
  const set = new Set();
  (games || []).forEach((g) => { const d = new Date(g.Date); if (!isNaN(d)) set.add(d.getFullYear()); });
  return Array.from(set).sort((x, y) => y - x);
}

// The year to open on: last year all through January (so the review still
// shows while the new season starts), otherwise the newest year with games.
function wrappedDefaultYear(games, now) {
  const years = wrappedYears(games);
  const y = now.getFullYear();
  if (now.getMonth() === 0 && years.includes(y - 1)) return y - 1;
  if (years.includes(y)) return y;
  return years.length ? years[0] : y;
}

// League nights, newest first: every date with a few games on it.
function wrappedNights(games) {
  const days = {};
  (games || []).forEach((g) => {
    const d = new Date(g.Date);
    if (isNaN(d)) return;
    const key = wrappedDayKey(d);
    if (!days[key]) days[key] = { key, date: d, games: 0 };
    days[key].games += 1;
  });
  return Object.values(days).filter((x) => x.games >= WRAPPED_MIN_NIGHT).sort((x, y) => (x.key < y.key ? 1 : -1));
}

// ---------- The stats of one span ----------

function wrappedSides(g) {
  return {
    A: [g.SideA_Player1, g.SideA_Player2].filter(Boolean),
    B: [g.SideB_Player1, g.SideB_Player2].filter(Boolean),
  };
}

// The rating change for one player in one game, or null when not stored.
function wrappedDelta(g, name) {
  const field = g.SideA_Player1 === name ? 'EloDeltaA1' : g.SideA_Player2 === name ? 'EloDeltaA2'
    : g.SideB_Player1 === name ? 'EloDeltaB1' : g.SideB_Player2 === name ? 'EloDeltaB2' : null;
  if (!field || g[field] === '' || g[field] == null) return null;
  const n = Number(g[field]);
  return Number.isFinite(n) ? n : null;
}

function wrappedStats(games, spanOrYear) {
  const span = { ...wrappedSpan(spanOrYear) };
  const list = wrappedGamesIn(games, span);
  // A Saturday morning isn't a "night".
  if (span.kind === 'night' && list.length && list[0].d.getHours() < 15) span.noun = 'day';

  const players = {};
  const days = {};
  const months = {};
  const duos = {};
  const rivals = {};
  const rows = [];
  let points = 0;

  const P = (name) => players[name] || (players[name] = {
    name, games: 0, wins: 0, margin: 0, points: 0, allowed: 0, delta: 0, hasDelta: false, seconds: 0,
    run: 0, runStart: null, best: 0, bestStart: null, bestEnd: null,
    close: { games: 0, wins: 0 }, singles: { games: 0, wins: 0 }, doubles: { games: 0, wins: 0 },
    days: {}, partners: {}, opps: {}, log: [], path: [],
  });
  const tally = (map, key, name, won) => {
    const r = map[key] || (map[key] = { name, games: 0, wins: 0 });
    r.games += 1;
    if (won) r.wins += 1;
    return r;
  };

  list.forEach(({ g, d }, index) => {
    const sides = wrappedSides(g);
    const score = { A: Number(g.ScoreA) || 0, B: Number(g.ScoreB) || 0 };
    const winner = g.Winner === 'A' ? 'A' : 'B';
    const live = Number(g.RallyCount) > 0;
    const margin = Math.abs(score.A - score.B);
    const row = { id: String(g.GameId), index, date: d, sides, score, winner, live, margin, total: score.A + score.B, seconds: Number(g.DurationSec) || 0 };
    rows.push(row);
    points += row.total;

    const day = wrappedDayKey(d);
    if (!days[day]) days[day] = { key: day, date: d, games: 0 };
    days[day].games += 1;
    months[d.getMonth()] = (months[d.getMonth()] || 0) + 1;

    ['A', 'B'].forEach((side) => {
      const mine = sides[side];
      const theirs = sides[side === 'A' ? 'B' : 'A'];
      const won = side === winner;
      mine.forEach((name) => {
        const p = P(name);
        p.games += 1;
        if (won) p.wins += 1;
        p.margin += won ? margin : -margin;
        p.points += score[side];
        p.allowed += score[side === 'A' ? 'B' : 'A'];
        p.seconds += row.seconds;
        const format = mine.length === 2 ? p.doubles : p.singles;
        format.games += 1; if (won) format.wins += 1;
        if (margin <= 2) { p.close.games += 1; if (won) p.close.wins += 1; }
        const delta = wrappedDelta(g, name);
        if (delta !== null) { p.delta += delta; if (delta !== 0) p.hasDelta = true; }
        p.path.push({ date: d, value: p.delta });
        if (won) {
          if (p.run === 0) p.runStart = d;
          p.run += 1;
          if (p.run > p.best) { p.best = p.run; p.bestStart = p.runStart; p.bestEnd = d; }
        } else {
          p.run = 0;
        }
        const pd = p.days[day] || (p.days[day] = { date: d, games: 0, wins: 0, results: [] });
        pd.games += 1; if (won) pd.wins += 1; pd.results.push(won ? 'W' : 'L');
        mine.filter((n) => n !== name).forEach((mate) => tally(p.partners, mate, mate, won));
        theirs.forEach((opp) => tally(p.opps, opp, opp, won));
        p.log.push({ row, side, won });
      });
      if (mine.length === 2) {
        const names = mine.slice().sort();
        const r = tally(duos, names.join('|'), null, won);
        r.names = names;
      }
    });

    sides.A.forEach((x) => sides.B.forEach((y) => {
      const names = [x, y].sort();
      const key = names.join('|');
      const r = rivals[key] || (rivals[key] = { names, games: 0, wins: { [names[0]]: 0, [names[1]]: 0 } });
      r.games += 1;
      r.wins[winner === 'A' ? x : y] += 1;
    }));
  });

  const roster = Object.values(players);
  roster.forEach((p) => { p.losses = p.games - p.wins; });
  const maxGames = roster.reduce((m, p) => Math.max(m, p.games), 0);
  // Games to be ranked by record: more of them over a longer stretch.
  const third = Math.ceil(maxGames / 3);
  const minGames = { year: Math.max(3, Math.min(10, third)), month: Math.max(3, Math.min(6, third)), week: Math.max(2, Math.min(4, third)) }[span.kind] || 2;
  const byRecord = (x, y) => (y.wins / y.games) - (x.wins / x.games) || y.wins - x.wins || y.margin - x.margin || x.name.localeCompare(y.name);
  return {
    span, rows, games: rows.length, points, players, roster, maxGames, minGames,
    days: Object.values(days), months, duos: Object.values(duos), rivals: Object.values(rivals),
    close: rows.filter((r) => r.margin <= 2).length,
    regulars: roster.filter((p) => p.games >= minGames).sort(byRecord),
    short: wrappedShortNames(roster.map((p) => p.name)),
    live: null,
  };
}

// ---------- Rally logs (live-scored games only) ----------

// Rallies come in as getGameRallies rows, or already squeezed by
// wrappedSqueeze: [servingSide, server, scored (1|0), elapsedSec].
function wrappedSqueeze(rallies) {
  return (rallies || []).map((r) => (Array.isArray(r) ? r : [r.ServingSide, r.Server, r.Result === 'Point' ? 1 : 0, Number(r.ElapsedSec) || 0]));
}

// What the game was played to, read off the final score (12–10 was to 11).
function wrappedTarget(score) {
  const hi = Math.max(score.A, score.B);
  const lo = Math.min(score.A, score.B);
  if (hi - lo > 2 || lo < 10) return Math.max(hi, 1);
  return lo >= 19 ? 21 : lo >= 14 ? 15 : 11;
}

// One game, rally by rally: the score after each one, who scored, and the
// furthest each side fell behind.
function wrappedTape(row, rallies) {
  const list = wrappedSqueeze(rallies);
  const score = { A: 0, B: 0 };
  const steps = [];
  const behind = { A: { by: 0, at: null }, B: { by: 0, at: null } };
  list.forEach(([side, server, scored, at]) => {
    if (scored) score[side] += 1;
    steps.push({ side, server, scored: Boolean(scored), A: score.A, B: score.B, at });
    ['A', 'B'].forEach((s) => {
      const by = score[s === 'A' ? 'B' : 'A'] - score[s];
      if (by > behind[s].by) behind[s] = { by, at: { A: score.A, B: score.B } };
    });
  });
  if (!steps.length || score.A !== row.score.A || score.B !== row.score.B) return null; // edited since, or cut short
  return { id: row.id, row, steps, behind };
}

function wrappedAddRallies(s, ralliesById) {
  const tapes = {};
  const players = {};
  const R = (name) => players[name] || (players[name] = {
    name, serves: 0, points: 0, turns: 0, run: 0, clutch: 0, closed: 0,
    serving: { games: 0, wins: 0 }, returning: { games: 0, wins: 0 },
  });
  let rallies = 0;
  let scored = 0;
  s.rows.forEach((row) => {
    const log = ralliesById && ralliesById[row.id];
    const tape = log ? wrappedTape(row, log) : null;
    if (!tape) return;
    tapes[row.id] = tape;
    const target = wrappedTarget(row.score);
    let run = 0;
    let last = null;
    let before = { A: 0, B: 0 };
    tape.steps.forEach((step, i) => {
      const other = step.side === 'A' ? 'B' : 'A';
      const p = R(step.server);
      rallies += 1;
      p.serves += 1;
      if (!last || last.server !== step.server || !last.scored) { p.turns += 1; run = 0; }
      if (step.scored) {
        scored += 1;
        run += 1;
        p.points += 1;
        p.run = Math.max(p.run, run);
        if (before[other] >= target - 1 && before[other] > before[step.side]) p.clutch += 1;
        if (i === tape.steps.length - 1) p.closed += 1;
      }
      row.sides[step.side].forEach((n) => { const r = R(n).serving; r.games += 1; if (step.scored) r.wins += 1; });
      row.sides[other].forEach((n) => { const r = R(n).returning; r.games += 1; if (!step.scored) r.wins += 1; });
      before = { A: step.A, B: step.B };
      last = step;
    });
  });
  const count = Object.keys(tapes).length;
  s.live = count ? { tapes, players, games: count, rallies, scored, returned: rallies - scored } : null;
  return s;
}

// Which games' rally logs the page should ask for: a whole night's, or just
// the one game a year's story features.
function wrappedRallyIds(s, name) {
  if (s.span.kind !== 'year') return s.rows.filter((r) => r.live).map((r) => r.id);
  const row = wrappedTightest(s, name, true);
  return row ? [row.id] : [];
}

// The closest game: smallest margin, then the longest, then a win.
function wrappedTightest(s, name, liveOnly) {
  const log = name ? (s.players[name] ? s.players[name].log : []) : s.rows.map((row) => ({ row, won: true }));
  const best = log.filter((x) => !liveOnly || x.row.live)
    .sort((x, y) => x.row.margin - y.row.margin || y.row.total - x.row.total || Number(y.won) - Number(x.won) || y.row.index - x.row.index)[0];
  return best ? best.row : null;
}

// ---------- Nicknames ----------
// Each one is earned from the numbers, and goes to the leader. If the leader
// already has a better one, the next player close behind gets it.

function wrappedNicknames(s) {
  const live = (key) => (p) => (s.live && s.live.players[p.name] ? s.live.players[p.name][key] : 0);
  const top = s.regulars.length > 1 ? s.regulars[0] : null;
  const regular = (p) => p.games >= s.minGames;
  // Won more of the last ten than of everything before them.
  const lately = (p) => {
    if (p.games < 20) return 0;
    const last = p.log.slice(-10).filter((x) => x.won).length;
    return Math.round((last / 10 - (p.wins - last) / (p.games - 10)) * 100);
  };
  // A month has enough games for the year's titles; a week goes by the night's.
  const long = s.span.kind === 'year' || s.span.kind === 'month';
  const titles = long ? [
    { title: 'The one to beat', icon: 'crown', value: (p) => (p === top ? 1 : 0), min: 1 },
    { title: 'Always on court', icon: 'clock', value: (p) => p.games, min: 5 },
    { title: 'The climber', icon: 'peak', value: (p) => (p.hasDelta ? p.delta : 0), min: 10 },
    { title: 'The hot streak', icon: 'flame', value: (p) => p.best, min: 4 },
    { title: 'Point machine', icon: 'bolt', value: (p) => p.margin, min: 10 },
    { title: 'Cool when it’s close', icon: 'ice', value: (p) => (p.close.games >= 3 && p.close.wins * 2 > p.close.games ? p.close.wins : 0), min: 2 },
    { title: 'Everyone’s partner', icon: 'pair', value: (p) => Object.keys(p.partners).length, min: 4 },
    { title: 'Goes it alone', icon: 'solo', value: (p) => p.singles.games, min: 3 },
    { title: 'Giant killer', icon: 'target', value: (p) => (top && p !== top && p.opps[top.name] ? p.opps[top.name].wins : 0), min: 2 },
    { title: 'Hard to score on', icon: 'shield', value: (p) => (regular(p) ? 21 - p.allowed / p.games : 0), min: 1, share: 0.97 },
    { title: 'Finishing strong', icon: 'rise', value: lately, min: 10 },
    { title: 'Goes the distance', icon: 'even', value: (p) => p.close.games, min: 4, share: 0.4 },
  ] : [
    { title: `Perfect ${s.span.noun}`, icon: 'crown', value: (p) => (p.wins === p.games && p.wins >= 2 ? p.wins : 0), min: 2 },
    { title: 'The closer', icon: 'flag', value: live('closed'), min: 2 },
    { title: 'Run machine', icon: 'flame', value: live('run'), min: 4 },
    { title: 'Cool at game point', icon: 'ice', value: live('clutch'), min: 2 },
    { title: 'Point machine', icon: 'bolt', value: (p) => p.margin, min: 5 },
    { title: 'Always on court', icon: 'clock', value: (p) => p.games, min: 4 },
    { title: 'The climber', icon: 'peak', value: (p) => (p.hasDelta ? p.delta : 0), min: 3 },
  ];
  const out = {};
  titles.forEach((t) => {
    const ranked = s.roster.map((p) => ({ p, v: t.value(p) })).filter((x) => x.v >= t.min)
      .sort((x, y) => y.v - x.v || y.p.wins - x.p.wins || x.p.name.localeCompare(y.p.name));
    if (!ranked.length) return;
    const pick = ranked.find((x) => !out[x.p.name] && x.v >= (t.share || 0.6) * ranked[0].v);
    if (pick) out[pick.p.name] = { title: t.title, icon: t.icon };
  });
  s.roster.forEach((p) => {
    if (out[p.name]) return;
    const pct = p.wins / p.games;
    if (long && p.games < s.minGames) out[p.name] = { title: 'Special guest', icon: 'star' };
    else if (pct > 0.5) out[p.name] = { title: 'Hard to beat', icon: 'spark' };
    else if (pct === 0.5) out[p.name] = { title: 'Dead even', icon: 'even' };
    else out[p.name] = { title: 'Kept swinging', icon: 'paddle' };
  });
  return out;
}

// ---------- Cards shared by both kinds of span ----------

function wrappedRankRows(s, list, value, format, max) {
  return list.slice().sort((x, y) => value(y) - value(x) || x.name.localeCompare(y.name)).slice(0, max || 99)
    .map((p) => ({ name: p.name, label: s.short[p.name], value: value(p), text: format(value(p)) }));
}

// Keeps a long ranking to the top few, plus the player it's about.
function wrappedTrimRows(rows, me, max) {
  if (rows.length <= max) return rows;
  const i = rows.findIndex((r) => r.name === me);
  return i < max ? rows.slice(0, max) : rows.slice(0, max - 1).concat(rows[i]);
}

function wrappedTeam(s, names, me) {
  return names.slice().sort((x, y) => (y === me) - (x === me)).map((n) => (n === me ? 'You' : s.short[n])).join(' & ');
}

// One game's score race. `me` null draws it from the winners' side.
function wrappedTapeCard(s, tape, me) {
  const { row } = tape;
  const side = me ? (row.sides.A.includes(me) ? 'A' : 'B') : row.winner;
  const other = side === 'A' ? 'B' : 'A';
  const won = row.winner === side;
  const mine = row.score[side];
  const theirs = row.score[other];
  const down = tape.behind[side];
  const up = tape.behind[other];
  const mates = row.sides[side].filter((n) => n !== me).map((n) => s.short[n]);
  const you = me ? 'You' : s.short[row.sides[side][0]] + (row.sides[side][1] ? ' & ' + s.short[row.sides[side][1]] : '');

  // The longest run of points on one serve, for whoever the card is about.
  let run = 0; let best = { n: 0, server: null }; let last = null;
  tape.steps.forEach((step) => {
    run = step.scored && step.side === side && last && last.scored && last.server === step.server ? run + 1 : (step.scored && step.side === side ? 1 : 0);
    if (run > best.n && (!me || step.server === me)) best = { n: run, server: step.server };
    last = step;
  });

  let head;
  let text = '';
  if (won && down.by >= 3) {
    head = me ? `Down ${down.at[side]}–${down.at[other]}\nYou won it ${mine}–${theirs}` : `Down ${down.at[side]}–${down.at[other]}\nThen won ${mine}–${theirs}`;
    if (best.n >= 3) text = me ? `Your longest run of serves that scored was ${best.n}` : `${s.short[best.server]} scored ${best.n} straight on serve`;
  } else if (won && row.margin <= 2) {
    head = `Won by ${row.margin}\n${mine}–${theirs}`;
    if (best.n >= 3) text = me ? `You scored ${best.n} straight on one serve` : `${s.short[best.server]} scored ${best.n} straight on serve`;
  } else if (won) {
    head = down.by === 0 ? `${mine}–${theirs}\nand never behind` : `${me ? 'You won it' : 'Won'} ${mine}–${theirs}`;
    if (best.n >= 3) text = me ? `You scored ${best.n} straight on one serve` : `${s.short[best.server]} scored ${best.n} straight on serve`;
  } else if (up.by >= 3) {
    head = `Up ${up.at[side]}–${up.at[other]}\nIt ended ${mine}–${theirs}`;
    text = 'That one stings';
  } else {
    head = row.margin <= 2 ? `Lost by ${row.margin}\n${mine}–${theirs}` : `It ended ${mine}–${theirs}`;
    if (best.n >= 3) text = `You scored ${best.n} straight on one serve`;
  }
  const oneNight = s.span.kind === 'night';
  const when = oneNight ? wrappedTime(row.date) : wrappedShortDate(row.date);
  const kicker = me ? `${when} ${mates.length ? `with ${mates[0]}` : 'in singles'}` : `${you} ${oneNight ? 'at' : 'on'} ${when}`;
  return {
    key: 'tape', kind: 'tape', kicker, head, text,
    tape: {
      steps: tape.steps.map((x) => ({ mine: x[side], theirs: x[other], dot: x.scored && x.side === side && (!me || x.server === me), server: x.server })),
      mine: { score: mine, label: wrappedTeam(s, row.sides[side], me) },
      theirs: { score: theirs, label: wrappedTeam(s, row.sides[other], null) },
    },
  };
}

// How good a story a game is: comebacks first, then nail-biters.
function wrappedDrama(tape, side) {
  const other = side === 'A' ? 'B' : 'A';
  const won = tape.row.winner === side;
  return (won ? 3 * tape.behind[side].by + 4 : 2 * tape.behind[other].by) + (tape.row.margin <= 2 ? 4 : 0);
}

function wrappedScoreRow(s, row, me) {
  const side = me ? (row.sides.A.includes(me) ? 'A' : 'B') : row.winner;
  const other = side === 'A' ? 'B' : 'A';
  return {
    mine: row.score[side], theirs: row.score[other], won: row.winner === side,
    when: s.span.kind !== 'night' ? wrappedShortDate(row.date) : row.live ? wrappedTime(row.date) : '',
    who: `${wrappedTeam(s, row.sides[side], me)} ${row.winner === side ? 'over' : 'lost to'} ${wrappedTeam(s, row.sides[other], null)}`,
  };
}

function wrappedPairRows(s, partners, max) {
  return partners.slice(0, max).map((r) => ({ label: r.names ? r.names.map((n) => s.short[n]).join(' & ') : s.short[r.name], wins: r.wins, games: r.games }));
}

function wrappedPartnerCard(s, p, minGames) {
  const all = Object.values(p.partners).sort((x, y) => y.games - x.games || y.wins - x.wins || x.name.localeCompare(y.name));
  if (!all.length) return null;
  const rated = all.filter((r) => r.games >= minGames && r.wins * 2 > r.games)
    .sort((x, y) => (y.wins / y.games) - (x.wins / x.games) || y.wins - x.wins || x.name.localeCompare(y.name));
  const best = rated[0];
  const most = all[0];
  // Two or more level at the top: naming one of them would be unfair.
  const level = best ? rated.filter((r) => r.wins === best.wins && r.games === best.games).length : 0;
  const head = !best ? `Most often with ${s.short[most.name]}`
    : level < 2 ? `Best with ${s.short[best.name]}\n${wrappedRecord(best.wins, best.games)}`
      : best.wins === best.games ? `Unbeaten with ${rated.filter((r) => r.wins === r.games).length} partners`
        : `${level} partners level at ${wrappedRecord(best.wins, best.games)}`;
  const rows = all.slice(0, 5);
  if (best && !rows.includes(best)) rows[rows.length - 1] = best;
  return {
    key: 'partners', kind: 'pairs', kicker: 'Your partners',
    head,
    rows: wrappedPairRows(s, rows, 5),
    text: best && best !== most ? `Most often with ${s.short[most.name]} in ${wrappedCount(most.games, 'game')}`
      : all.length > 1 ? `${wrappedCount(all.length, 'different partner')} in all` : '',
  };
}

function wrappedTitleCard(s, name, nick) {
  return { key: 'title', kind: 'title', kicker: s.span.title, name: s.short[name], persona: nick.title, icon: nick.icon };
}

function wrappedEndCard(s, name) {
  return name
    ? { key: 'end', kind: 'end', kicker: `That was your ${s.span.noun}`, head: `See you on the court\n${s.short[name]}`, player: name }
    : { key: 'end', kind: 'end', kicker: `That was the ${s.span.noun}`, head: 'Now find yours', player: null };
}

// ---------- Cards about one player ----------

// Who you beat most and who beat you most, on either side of the net.
function wrappedRivalsCard(s, p, minGames) {
  const opps = Object.values(p.opps).filter((o) => o.games >= minGames);
  const nemesis = opps.filter((o) => o.wins * 2 < o.games)
    .sort((x, y) => (x.wins / x.games) - (y.wins / y.games) || (y.games - y.wins) - (x.games - x.wins) || x.name.localeCompare(y.name))[0];
  const edge = opps.filter((o) => o.wins * 2 > o.games)
    .sort((x, y) => (y.wins / y.games) - (x.wins / x.games) || y.wins - x.wins || x.name.localeCompare(y.name))[0];
  if (!nemesis && !edge) return null;
  const rows = opps.slice().sort((x, y) => y.games - x.games || x.name.localeCompare(y.name)).slice(0, 5);
  [edge, nemesis].forEach((must) => { if (must && !rows.includes(must)) rows[rows.map((r) => r !== edge && r !== nemesis).lastIndexOf(true)] = must; });
  rows.sort((x, y) => (y.wins / y.games) - (x.wins / x.games) || y.games - x.games);
  return { key: 'rivals', kind: 'net', kicker: 'Across the net',
    rows: rows.map((o) => ({ label: s.short[o.name], mine: o.wins, theirs: o.games - o.wins })),
    head: nemesis ? `${s.short[nemesis.name]} took ${nemesis.games - nemesis.wins} of ${nemesis.games} from you` : `You took ${edge.wins} of ${edge.games} from ${s.short[edge.name]}`,
    text: nemesis && edge ? `You took ${edge.wins} of ${edge.games} from ${s.short[edge.name]}` : '' };
}

// The rating across the span: a line from where they started to where they are.
function wrappedRatingPathCard(p) {
  if (!p.hasDelta || Math.round(p.delta) === 0) return null;
  const peak = p.path.reduce((m, x) => (x.value > m.value ? x : m), { value: 0, date: null });
  return { key: 'rating', kind: 'path', kicker: 'Your rating', big: { n: Math.abs(Math.round(p.delta)), pre: p.delta > 0 ? '+' : '−' }, unit: 'points',
    path: [0].concat(p.path.map((x) => x.value)), from: wrappedShortDate(p.path[0].date), to: wrappedShortDate(p.path[p.path.length - 1].date),
    text: peak.date && Math.round(peak.value) > Math.round(p.delta) ? `Your high point was ${wrappedSigned(peak.value)} on ${wrappedShortDate(peak.date)}` : p.delta > 0 ? 'You finished at your high point' : 'Every game from here is a way back up' };
}

// Doubles, singles and close games, side by side.
function wrappedWhereYouWinCard(p) {
  const rings = [['Doubles', p.doubles, 'Strongest in doubles'], ['Singles', p.singles, 'Strongest in singles'], ['Decided by 2', p.close, 'Strongest when it’s close']]
    .filter((r) => r[1].games >= WRAPPED_MIN_PAIR);
  if (rings.length < 2) return null;
  const top = rings.slice().sort((x, y) => (y[1].wins / y[1].games) - (x[1].wins / x[1].games))[0];
  return { key: 'rings', kind: 'rings', kicker: 'Where you win', head: top[2],
    rings: rings.map(([label, r]) => ({ label, pct: r.wins / r.games, note: `${r.wins} of ${r.games}` })) };
}

function wrappedBestRunCard(p, atLeast) {
  if (p.best < atLeast) return null;
  return { key: 'streak', kind: 'balls', kicker: 'Your best run', big: { n: p.best }, unit: 'straight wins', size: 'large',
    balls: Array(p.best).fill('on'), alt: `${p.best} wins in a row`, text: wrappedDateRange(p.bestStart, p.bestEnd) };
}

function wrappedBiggestDayCard(p) {
  const day = Object.values(p.days).sort((x, y) => y.games - x.games || y.wins - x.wins || x.date - y.date)[0];
  if (!day || day.games < 3 || day.wins === 0) return null;
  return { key: 'day', kind: 'strip', kicker: 'Your biggest day', head: `${day.games} games on ${wrappedShortDate(day.date)}`,
    slots: day.results.map((r) => ({ result: r })), text: `${wrappedCount(day.wins, 'win')} and ${wrappedCount(day.games - day.wins, 'loss', 'losses')} in one day` };
}

// ---------- One player's story ----------

function wrappedPlayerYear(s, p, nick, opts) {
  const me = p.name;
  const cards = [wrappedTitleCard(s, me, nick)];

  cards.push({ key: 'games', kind: 'balls', kicker: `Your ${s.span.title}`, big: { n: p.games }, unit: p.games === 1 ? 'game' : 'games',
    balls: p.log.map((x) => (x.won ? 'on' : 'off')), alt: `${p.wins} won, ${p.losses} lost`,
    text: p.wins ? `${wrappedCount(p.wins, 'win')} and ${wrappedCount(p.losses, 'loss', 'losses')}\nA ball for every game\nSolid when you won` : 'A ball for every game\nThe first win fills one in' });

  const place = s.regulars.indexOf(p);
  if (place >= 0 && s.regulars.length >= 3) {
    const rows = wrappedTrimRows(s.regulars.map((r) => ({ name: r.name, label: s.short[r.name], value: r.wins / r.games, text: wrappedPct(r.wins, r.games) + '%' })), me, 9);
    cards.push({ key: 'winrate', kind: 'rank', kicker: 'Games won', rows, me, party: place === 0,
      head: place === 0 ? `${wrappedPct(p.wins, p.games)}%\nBest in the league` : `${wrappedPct(p.wins, p.games)}%\n${wrappedOrdinal(place + 1)} of ${s.regulars.length}`,
      text: `Everyone with ${s.minGames} games or more` });
  }

  const partners = wrappedPartnerCard(s, p, WRAPPED_MIN_PAIR);
  if (partners) cards.push(partners);

  const rivals = wrappedRivalsCard(s, p, WRAPPED_MIN_PAIR);
  if (rivals) cards.push(rivals);

  if (opts.rating !== false) {
    const rating = wrappedRatingPathCard(p);
    if (rating) cards.push(rating);
  }

  [wrappedWhereYouWinCard(p), wrappedBestRunCard(p, 2), wrappedBiggestDayCard(p)].filter(Boolean).forEach((c) => cards.push(c));

  const featured = wrappedTightest(s, me, true);
  const tape = featured && s.live ? s.live.tapes[featured.id] : null;
  if (tape) {
    cards.push(wrappedTapeCard(s, tape, me));
  } else {
    const tight = wrappedTightest(s, me, false);
    const big = p.log.filter((x) => x.won).sort((x, y) => y.row.margin - x.row.margin || y.row.index - x.row.index)[0];
    const rows = [big && big.row, tight].filter((r, i, a) => r && a.indexOf(r) === i);
    if (rows.length === 2) {
      cards.push({ key: 'scores', kind: 'scores', tall: true, kicker: 'Two scores to remember', head: 'Your biggest win and your closest game', rows: rows.map((r) => wrappedScoreRow(s, r, me)) });
    }
  }

  cards.push({ key: 'grid', kind: 'grid', kicker: `Your ${s.span.title} in numbers`, head: `${s.short[me]}\n${nick.title}`,
    cells: [['Games', String(p.games)], ['Record', wrappedRecord(p.wins, p.games)], ['Won', wrappedPct(p.wins, p.games) + '%'],
      ['Points', p.points.toLocaleString('en-US')], ['Plus/minus', wrappedSigned(p.margin)], ['Best run', String(p.best)],
      ['Days', String(Object.keys(p.days).length)], ['Partners', String(Object.keys(p.partners).length)], ['Close wins', String(p.close.wins)]] });
  cards.push(wrappedEndCard(s, me));
  return cards;
}

// The rankings a night can brag about, in the order they're worth showing.
function wrappedNightRanks(s) {
  const live = (key) => (p) => (s.live.players[p.name] ? s.live.players[p.name][key] : 0);
  const ranks = [{ key: 'margin', kicker: 'Plus/minus', value: (p) => p.margin, format: (v) => wrappedSigned(v), min: 1, brag: (v) => `${wrappedSigned(v)}\nBest of the ${s.span.noun}`, rest: (v, n) => `${wrappedSigned(v)}\n${wrappedOrdinal(n)} of everyone` }];
  if (s.live) {
    ranks.unshift(
      { key: 'clutch', kicker: 'Points scored facing game point', value: live('clutch'), format: String, min: 2, brag: (v) => `${v} saves\nNobody had more`, rest: (v) => `You saved ${v}` },
      { key: 'closed', kicker: 'Games you served out', value: live('closed'), format: String, min: 2, brag: (v) => `${v} games ended on your serve`, rest: (v) => `${v} games ended on your serve` },
      { key: 'run', kicker: 'Longest run on one serve', value: live('run'), format: String, min: 3, brag: (v) => `${v} straight\nBest of the ${s.span.noun}`, rest: (v) => `${v} straight on one serve` },
      { key: 'turn', kicker: 'Points per turn at serve', value: (p) => { const r = s.live.players[p.name]; return r && r.turns >= 5 ? r.points / r.turns : 0; }, format: (v) => v.toFixed(2), min: 0.5, brag: (v) => `${v.toFixed(2)}\nBest of the ${s.span.noun}`, rest: (v, n) => `${v.toFixed(2)}\n${wrappedOrdinal(n)} best` },
    );
  }
  return ranks;
}

// This player's live-scored games, the best story first.
function wrappedPlayerTapes(s, p) {
  if (!s.live) return [];
  return p.log.filter((x) => s.live.tapes[x.row.id]).map((x) => ({ tape: s.live.tapes[x.row.id], drama: wrappedDrama(s.live.tapes[x.row.id], x.side) }))
    .sort((x, y) => y.drama - x.drama || y.tape.row.index - x.tape.row.index);
}

// The two rankings this player comes out best in.
function wrappedBestRankCards(s, p) {
  const me = p.name;
  return wrappedNightRanks(s).map((k) => {
    const rows = wrappedRankRows(s, s.roster, k.value, k.format);
    const mine = rows.find((x) => x.name === me);
    const ahead = rows.filter((x) => x.value > mine.value).length;
    const tied = rows.filter((x) => x.value === mine.value).length > 1;
    return { k, rows, value: mine.value, place: ahead + 1, tied };
  }).filter((x) => x.value >= x.k.min).sort((x, y) => x.place - y.place || Number(x.tied) - Number(y.tied)).slice(0, 2)
    .map((x) => ({ key: `rank-${x.k.key}`, kind: 'rank', kicker: x.k.kicker, me, rows: wrappedTrimRows(x.rows, me, 9), party: x.place === 1 && !x.tied,
      head: x.place === 1 && !x.tied ? x.k.brag(x.value) : x.k.rest(x.value, x.place), text: '' }));
}

function wrappedYourScoresCard(s, p) {
  const rows = p.log.slice().sort((x, y) => Number(y.won) - Number(x.won) || y.row.margin - x.row.margin).slice(0, 5).map((x) => wrappedScoreRow(s, x.row, p.name));
  return { key: 'scores', kind: 'scores', kicker: 'Your scores', head: rows[0].won ? `Biggest win\n${rows[0].mine}–${rows[0].theirs}` : 'The scores', rows };
}

// How far the rating moved, next to everyone else's move.
function wrappedRatingShiftCard(s, p) {
  if (!p.hasDelta || Math.round(p.delta) === 0) return null;
  return { key: 'rating', kind: 'shift', kicker: 'Your rating', big: { n: Math.abs(Math.round(p.delta)), pre: p.delta > 0 ? '+' : '−' }, unit: `points that ${s.span.noun}`,
    value: p.delta, others: s.roster.filter((x) => x !== p && x.hasDelta).map((x) => x.delta), text: 'The faint dots are everyone else who played' };
}

function wrappedPlayerNight(s, p, nick, opts) {
  const me = p.name;
  const { noun } = s.span;
  const cards = [wrappedTitleCard(s, me, nick)];
  const r = s.live ? s.live.players[me] : null;

  // Every game of the night, yours marked. A very long day shows only yours.
  const mine = {};
  p.log.forEach((x) => { mine[x.row.id] = x.won ? 'W' : 'L'; });
  const slots = (s.games <= 12 ? s.rows : p.log.map((x) => x.row)).map((row) => ({ result: mine[row.id] || null, label: row.live ? wrappedTime(row.date).replace(/\s?[AP]M/i, '') : '' }));
  const timed = p.log.every((x) => x.row.seconds > 0);
  cards.push({ key: 'games', kind: 'strip', kicker: `Your ${noun}`, slots,
    head: `${p.games === s.games ? `All ${s.games}` : `${p.games} of ${s.games}`} games\n${wrappedRecord(p.wins, p.games)} and ${p.margin ? wrappedSigned(p.margin) : 'even'}`,
    text: timed && p.seconds >= 60 ? `${wrappedCount(Math.round(p.seconds / 60), 'minute')} on court` : '' });

  const tapes = wrappedPlayerTapes(s, p);
  if (tapes[0]) cards.push(wrappedTapeCard(s, tapes[0].tape, me));

  const ranks = wrappedBestRankCards(s, p);
  if (ranks[0]) cards.push(ranks[0]);

  const partners = wrappedPartnerCard(s, p, 1);
  if (partners) cards.push(partners);

  if (r && r.serves >= 5) {
    cards.push({ key: 'serves', kind: 'balls', kicker: 'Your serves', head: `${r.points} of ${r.serves} scored`,
      balls: Array.from({ length: r.serves }, (_, i) => (i < r.points ? 'on' : 'off')), alt: `${r.points} of ${r.serves} serves scored`,
      text: `${(r.points / r.turns).toFixed(2)} points every time you got the ball` });
  }
  if (tapes[1] && tapes[1].drama >= 11) cards.push({ ...wrappedTapeCard(s, tapes[1].tape, me), key: 'tape-2' });
  if (ranks[1]) cards.push(ranks[1]);
  if (r && r.serving.games >= 10 && r.returning.games >= 10) {
    const a = r.serving.wins / r.serving.games;
    const b = r.returning.wins / r.returning.games;
    cards.push({ key: 'rings', kind: 'rings', kicker: 'Rallies your side won', head: b > a ? 'Better on the return' : a > b ? 'Better on the serve' : 'Even on both ends',
      rings: [{ label: 'Serving', pct: a, note: `${r.serving.wins} of ${r.serving.games}` }, { label: 'Returning', pct: b, note: `${r.returning.wins} of ${r.returning.games}` }] });
  }
  if (!tapes.length) cards.push(wrappedYourScoresCard(s, p));

  if (opts.rating !== false) {
    const rating = wrappedRatingShiftCard(s, p);
    if (rating) cards.push(rating);
  }

  const cells = [['Games', String(p.games)], ['Record', wrappedRecord(p.wins, p.games)], ['Plus/minus', wrappedSigned(p.margin)]];
  if (r) {
    cells.push(['Serve points', String(r.points)], ['Per turn', (r.turns ? r.points / r.turns : 0).toFixed(2)], ['Best run', String(r.run)],
      ['Served out', String(r.closed)], ['Game points saved', String(r.clutch)], timed ? ['Minutes', String(Math.round(p.seconds / 60))] : ['Partners', String(Object.keys(p.partners).length)]);
  } else {
    cells.push(['Points', String(p.points)], ['Best run', String(p.best)], ['Partners', String(Object.keys(p.partners).length)]);
  }
  cards.push({ key: 'grid', kind: 'grid', kicker: `Your ${noun} in numbers`, head: `${s.short[me]}\n${nick.title}`, cells });
  cards.push(wrappedEndCard(s, me));
  return cards;
}

// ---------- The league's story ----------

function wrappedDuoCard(s, minGames) {
  // Most wins clear of losses, so 10–0 beats 13–5.
  const clear = (d) => d.wins * 2 - d.games;
  const duos = s.duos.filter((d) => d.games >= minGames && clear(d) > 0)
    .sort((x, y) => clear(y) - clear(x) || y.wins - x.wins || x.names.join().localeCompare(y.names.join()));
  if (!duos.length) return null;
  const top = duos[0];
  return { key: 'duo', kind: 'pairs', kicker: 'The duo to beat', star: top.names[0], head: `${s.short[top.names[0]]} & ${s.short[top.names[1]]}\n${wrappedRecord(top.wins, top.games)}`, rows: wrappedPairRows(s, duos, 5), text: '' };
}

function wrappedMostGamesCard(s) {
  if (s.roster.length < 3) return null;
  const rows = wrappedRankRows(s, s.roster, (p) => p.games, String, 8);
  const top = rows.filter((r) => r.value === rows[0].value);
  return { key: 'most-games', kind: 'rank', kicker: 'Most games', rows, me: top.length === 1 ? top[0].name : null, star: rows[0].name,
    head: top.length === 1 ? `${rows[0].label} played ${rows[0].value}` : `${top.slice(0, 3).map((r) => r.label).join(' & ')}\n${rows[0].value} each`, text: '' };
}

function wrappedBestRecordCard(s) {
  const best = s.regulars[0];
  if (!best || s.regulars.length < 2) return null;
  return { key: 'best-record', kind: 'rank', kicker: 'Best record', me: best.name, star: best.name, party: true,
    rows: s.regulars.slice(0, 8).map((p) => ({ name: p.name, label: s.short[p.name], value: p.wins / p.games, text: wrappedPct(p.wins, p.games) + '%' })),
    head: `${s.short[best.name]} won ${wrappedPct(best.wins, best.games)}%`, text: `${wrappedRecord(best.wins, best.games)}\nEveryone with ${s.minGames} games or more` };
}

function wrappedClimberCard(s, text, atLeast) {
  const climbers = s.roster.filter((p) => p.hasDelta && Math.round(p.delta) > 0);
  if (climbers.length < (atLeast || 1)) return null;
  const rows = wrappedRankRows(s, climbers, (p) => p.delta, wrappedSigned, 6);
  return { key: 'climber', kind: 'rank', kicker: 'Biggest climb', rows, me: rows[0].name, star: rows[0].name, head: `${rows[0].label} rose ${Math.round(rows[0].value)} points`, text };
}

// A rivalry is close: the trailing player won at least 30% of meetings.
function wrappedRivalryCard(s) {
  const trailing = (r) => Math.min(r.wins[r.names[0]], r.wins[r.names[1]]);
  const rivalry = s.rivals.filter((r) => r.games >= WRAPPED_MIN_RIVALRY && trailing(r) >= 0.3 * r.games)
    .sort((x, y) => y.games - x.games
      || Math.abs(x.wins[x.names[0]] - x.wins[x.names[1]]) - Math.abs(y.wins[y.names[0]] - y.wins[y.names[1]])
      || x.names.join().localeCompare(y.names.join()))[0];
  if (!rivalry) return null;
  const [p, q] = rivalry.names.slice().sort((x, y) => rivalry.wins[y] - rivalry.wins[x]);
  return { key: 'rivalry', kind: 'split', kicker: `The rivalry of the ${s.span.noun}`, star: p, head: `${s.short[p]} vs ${s.short[q]}`,
    a: { n: rivalry.wins[p], label: s.short[p] }, b: { n: rivalry.wins[q], label: s.short[q] }, text: `On opposite sides ${rivalry.games} times` };
}

function wrappedHotStreakCard(s) {
  const streak = s.roster.slice().sort((x, y) => y.best - x.best || (x.bestEnd || 0) - (y.bestEnd || 0))[0];
  if (!streak || streak.best < WRAPPED_MIN_STREAK) return null;
  return { key: 'streak', kind: 'balls', kicker: 'The hottest streak', big: { n: streak.best }, unit: `straight for ${s.short[streak.name]}`, size: 'large', star: streak.name,
    balls: Array(streak.best).fill('on'), alt: `${streak.best} wins in a row`, text: wrappedDateRange(streak.bestStart, streak.bestEnd) };
}

function wrappedCloseCard(s) {
  if (!s.close) return null;
  const rows = s.rows.filter((r) => r.margin <= 2).sort((x, y) => y.total - x.total || y.index - x.index).slice(0, 4);
  return { key: 'close', kind: 'scores', kicker: 'Decided by just 2 points', head: s.close === 1 ? '1 game was that close' : `${s.close} games were that close`, rows: rows.map((r) => wrappedScoreRow(s, r, null)), text: '' };
}

function wrappedLeagueYear(s, opts) {
  const cards = [{ key: 'title', kind: 'title', kicker: opts.league || 'The league', name: s.span.title, persona: 'The whole league', icon: 'ball' }];
  cards.push({ key: 'games', kind: 'stat', kicker: `In ${s.span.title} the league played`, big: { n: s.games }, unit: s.games === 1 ? 'game' : 'games',
    text: `${wrappedCount(s.points, 'point')} and ${wrappedCount(s.roster.length, 'player')}` });

  const busiest = s.days.slice().sort((x, y) => y.games - x.games || x.date - y.date)[0];
  if (busiest && busiest.games >= 2 && s.days.length >= 2) {
    const first = Math.min(...Object.keys(s.months).map(Number));
    const last = Math.max(...Object.keys(s.months).map(Number));
    const bars = [];
    for (let m = first; m <= last; m += 1) bars.push({ label: new Date(2026, m, 1).toLocaleDateString('en-US', { month: 'short' }), value: s.months[m] || 0, on: m === busiest.date.getMonth() });
    cards.push({ key: 'busiest', kind: 'columns', kicker: 'The busiest day', head: `${busiest.games} games on ${wrappedShortDate(busiest.date)}`, bars, text: `Month by month over ${wrappedCount(s.days.length, 'day')}` });
  }

  const shared = [wrappedMostGamesCard(s), wrappedBestRecordCard(s),
    opts.rating === false ? null : wrappedClimberCard(s, 'League rating from the start of the year to now'),
    wrappedDuoCard(s, WRAPPED_MIN_PAIR), wrappedRivalryCard(s), wrappedHotStreakCard(s), wrappedCloseCard(s)];
  shared.filter(Boolean).forEach((c) => cards.push(c));

  const featured = wrappedTightest(s, null, true);
  if (featured && s.live && s.live.tapes[featured.id]) cards.push(wrappedTapeCard(s, s.live.tapes[featured.id], null));
  cards.push(wrappedEndCard(s, null));
  return cards;
}

function wrappedMarginCard(s) {
  const rows = wrappedRankRows(s, s.roster, (p) => p.margin, wrappedSigned);
  if (rows.length < 3 || rows[0].value <= 0) return null;
  return { key: 'margin', kind: 'rank', kicker: 'Plus/minus', me: rows[0].name, star: rows[0].name, party: true, rows: rows.slice(0, 9), head: `${rows[0].label} finished ${rows[0].text}`, text: 'Points scored minus points allowed' };
}

// The game with the best story: a comeback, or a nail-biter.
function wrappedBestGameCard(s) {
  const tape = s.live ? Object.values(s.live.tapes).sort((x, y) => wrappedDrama(y, y.row.winner) - wrappedDrama(x, x.row.winner) || y.row.index - x.row.index)[0] : null;
  return tape ? { ...wrappedTapeCard(s, tape, null), kicker: `Game of the ${s.span.noun} for ${wrappedTeam(s, tape.row.sides[tape.row.winner], null)}` } : null;
}

function wrappedLeagueNight(s, opts) {
  const { noun } = s.span;
  const cards = [{ key: 'title', kind: 'title', kicker: opts.league || 'The league', name: wrappedShortDate(s.span.start), persona: `The whole ${noun}`, icon: 'ball' }];
  cards.push({ key: 'games', kind: 'stat', kicker: s.span.title, big: { n: s.games }, unit: s.games === 1 ? 'game' : 'games',
    text: `${wrappedCount(s.roster.length, 'player')} and ${wrappedCount(s.points, 'point')}${s.live ? ` over ${wrappedCount(s.live.rallies, 'scored rally', 'scored rallies')}` : ''}` });

  if (s.live && s.live.rallies >= 20) {
    const pct = wrappedPct(s.live.returned, s.live.rallies);
    cards.push({ key: 'rallies', kind: 'split', kicker: 'Rally by rally', head: pct >= 50 ? `Returners won ${pct}% of rallies` : `Servers won ${100 - pct}% of rallies`,
      a: { n: s.live.scored, label: 'Points on serve' }, b: { n: s.live.returned, label: 'Won by the return' }, text: `From ${wrappedCount(s.live.games, 'live scored game')}` });
  }

  const margin = wrappedMarginCard(s);
  if (margin) cards.push(margin);

  const best = wrappedBestGameCard(s);
  if (best) cards.push(best);

  const duo = wrappedDuoCard(s, 2);
  if (duo && s.duos.length > 1) cards.push(duo);

  const climber = opts.rating === false ? null : wrappedClimberCard(s, '', 2);
  if (climber) cards.push(climber);

  const show = s.games <= 9 ? s.rows : s.rows.slice().sort((x, y) => x.margin - y.margin || y.total - x.total).slice(0, 8).sort((x, y) => x.index - y.index);
  cards.push({ key: 'scores', kind: 'scores', kicker: s.games <= 9 ? 'Game by game' : 'The closest games', head: '', rows: show.map((r) => wrappedScoreRow(s, r, null)), text: '' });
  cards.push(wrappedEndCard(s, null));
  return cards;
}

// ---------- The whole thing ----------

// The cards of one story: a player's, or the league's when no name is given.
// opts: { league: 'FreightWise', rating: false to leave rating cards out }.
function wrappedStory(s, name, opts) {
  const o = opts || {};
  if (!s.games) return [];
  if (!name) return s.span.kind === 'year' ? wrappedLeagueYear(s, o) : wrappedLeagueNight(s, o);
  const p = s.players[name];
  if (!p) return [];
  const nick = wrappedNicknames(s)[name];
  return s.span.kind === 'year' ? wrappedPlayerYear(s, p, nick, o) : wrappedPlayerNight(s, p, nick, o);
}

const WrappedCore = {
  wrappedWallClock, wrappedYears, wrappedDefaultYear, wrappedNights, wrappedYearSpan, wrappedMonthSpan, wrappedWeekSpan, wrappedNightSpan, wrappedStats, wrappedAddRallies, wrappedRallyIds,
  wrappedSqueeze, wrappedTape, wrappedTarget, wrappedNicknames, wrappedStory, wrappedShortNames, wrappedShortDate, wrappedSigned, wrappedOrdinal, wrappedPct, wrappedDayKey, wrappedCount, wrappedRecord,
  // Cards the weekly and monthly recaps share with the year and the night.
  wrappedTitleCard, wrappedEndCard, wrappedTapeCard, wrappedPlayerTapes, wrappedBestRankCards, wrappedYourScoresCard, wrappedRatingShiftCard, wrappedRatingPathCard,
  wrappedPartnerCard, wrappedRivalsCard, wrappedWhereYouWinCard, wrappedBestRunCard, wrappedBiggestDayCard, wrappedRankRows, wrappedTrimRows,
  wrappedMostGamesCard, wrappedBestRecordCard, wrappedMarginCard, wrappedClimberCard, wrappedDuoCard, wrappedRivalryCard, wrappedHotStreakCard, wrappedBestGameCard, wrappedCloseCard,
  WRAPPED_MIN_NIGHT,
};
// The page reads the functions above as they are; Node and the league
// function (an ES module, which can't see them) read this one name.
globalThis.WrappedCore = WrappedCore;
if (typeof module !== 'undefined') module.exports = WrappedCore;
