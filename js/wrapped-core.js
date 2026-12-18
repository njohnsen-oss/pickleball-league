// Pickleballers Wrapped (Phase 13): a year in review, worked out in the
// browser from getGames. Pure functions only, so they also load in Node for
// tests. The page itself is js/wrapped.js.
//
// A card is { key, lead, big, kind, line }: read top to bottom it's one
// sentence ("The busiest day was" / "Sep 6" / "A Saturday: 10 games.").
// kind ('num' | 'name' | 'date' | 'words') only picks the type size.

const WRAPPED_MIN_STREAK = 3;   // league streak card needs at least this many
const WRAPPED_MIN_PAIR = 3;     // duo / nemesis / edge need this many games
const WRAPPED_MIN_RIVALRY = 4;  // meetings before two players are a rivalry

function wrappedSides(g) {
  return {
    a: [g.SideA_Player1, g.SideA_Player2].filter(Boolean),
    b: [g.SideB_Player1, g.SideB_Player2].filter(Boolean),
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

function wrappedDayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function wrappedShortDate(d) {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function wrappedWeekday(d) {
  return d.toLocaleDateString('en-US', { weekday: 'long' });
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

function wrappedList(names) {
  return names.length <= 2 ? names.join(' & ') : names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
}

function wrappedDateRange(a, b) {
  return wrappedDayKey(a) === wrappedDayKey(b) ? `on ${wrappedShortDate(a)}` : `${wrappedShortDate(a)} to ${wrappedShortDate(b)}`;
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

function wrappedStats(games, year) {
  const list = (games || [])
    .map((g) => ({ g, d: new Date(g.Date) }))
    .filter((x) => !isNaN(x.d) && x.d.getFullYear() === year)
    .sort((x, y) => x.d - y.d);

  const players = {};
  const days = {};
  const duos = {};
  const rivals = {};
  let points = 0;
  let close = 0;
  let longest = null;

  const P = (name) => players[name] || (players[name] = {
    name, games: 0, wins: 0, losses: 0, delta: 0, hasDelta: false,
    run: 0, runStart: null, best: 0, bestStart: null, bestEnd: null,
    days: {}, partners: {}, opps: {},
  });

  list.forEach(({ g, d }) => {
    const { a, b } = wrappedSides(g);
    const sa = Number(g.ScoreA) || 0;
    const sb = Number(g.ScoreB) || 0;
    const aWon = g.Winner === 'A';
    points += sa + sb;
    if (Math.abs(sa - sb) === 2) close += 1;
    if (!longest || sa + sb > longest.total) longest = { total: sa + sb, hi: Math.max(sa, sb), lo: Math.min(sa, sb) };

    const day = wrappedDayKey(d);
    if (!days[day]) days[day] = { date: d, games: 0 };
    days[day].games += 1;

    [[a, b, aWon], [b, a, !aWon]].forEach(([mine, theirs, won]) => {
      mine.forEach((name) => {
        const p = P(name);
        p.games += 1;
        if (won) p.wins += 1; else p.losses += 1;
        const delta = wrappedDelta(g, name);
        if (delta !== null) { p.delta += delta; if (delta !== 0) p.hasDelta = true; }
        if (won) {
          if (p.run === 0) p.runStart = d;
          p.run += 1;
          if (p.run > p.best) { p.best = p.run; p.bestStart = p.runStart; p.bestEnd = d; }
        } else {
          p.run = 0;
        }
        if (!p.days[day]) p.days[day] = { date: d, games: 0, wins: 0 };
        p.days[day].games += 1;
        if (won) p.days[day].wins += 1;
        mine.filter((n) => n !== name).forEach((mate) => {
          const r = p.partners[mate] || (p.partners[mate] = { name: mate, games: 0, wins: 0 });
          r.games += 1; if (won) r.wins += 1;
        });
        theirs.forEach((opp) => {
          const r = p.opps[opp] || (p.opps[opp] = { name: opp, games: 0, wins: 0 });
          r.games += 1; if (won) r.wins += 1;
        });
      });
      if (mine.length === 2) {
        const key = mine.slice().sort().join('|');
        const r = duos[key] || (duos[key] = { names: mine.slice().sort(), games: 0, wins: 0 });
        r.games += 1; if (won) r.wins += 1;
      }
    });

    a.forEach((x) => b.forEach((y) => {
      const names = [x, y].sort();
      const key = names.join('|');
      const r = rivals[key] || (rivals[key] = { names, games: 0, wins: { [names[0]]: 0, [names[1]]: 0 } });
      r.games += 1;
      r.wins[aWon ? x : y] += 1;
    }));
  });

  const roster = Object.values(players);
  const maxGames = roster.reduce((m, p) => Math.max(m, p.games), 0);
  const minGames = Math.max(3, Math.min(10, Math.ceil(maxGames / 3)));
  const regulars = roster.filter((p) => p.games >= minGames)
    .sort((x, y) => (y.wins / y.games) - (x.wins / x.games) || y.wins - x.wins || x.name.localeCompare(y.name));
  return { year, games: list.length, points, close, longest, days: Object.values(days), players, roster, duos: Object.values(duos), rivals: Object.values(rivals), maxGames, minGames, regulars };
}

function wrappedLeagueCards(s) {
  const cards = [];
  cards.push({ key: 'games', lead: `In ${s.year} the league played`, big: String(s.games), kind: 'num',
    line: `games. ${s.points.toLocaleString('en-US')} points, ${s.roster.length} players.` });

  const busiest = s.days.slice().sort((x, y) => y.games - x.games || x.date - y.date)[0];
  if (busiest && busiest.games >= 2) {
    cards.push({ key: 'busiest', lead: 'The busiest day was', big: wrappedShortDate(busiest.date), kind: 'date',
      line: `A ${wrappedWeekday(busiest.date)}: ${busiest.games} games in one day.` });
  }

  const most = s.roster.filter((p) => p.games === s.maxGames).map((p) => p.name).sort();
  if (most.length && most.length <= 3) {
    cards.push({ key: 'most-games', lead: 'Nobody played more than', big: wrappedList(most), kind: 'name',
      line: `${s.maxGames} games${most.length > 1 ? ' each' : ''}.` });
  }

  const top = s.regulars[0];
  if (top && s.regulars.length >= 2) {
    cards.push({ key: 'best-record', lead: 'The best record belongs to', big: top.name, kind: 'name',
      line: `${top.wins}–${top.losses}, winning ${wrappedPct(top.wins, top.games)}% of games (players with ${s.minGames}+ games).` });
  }

  const climber = s.roster.filter((p) => p.hasDelta && Math.round(p.delta) > 0).sort((x, y) => y.delta - x.delta)[0];
  if (climber) {
    cards.push({ key: 'climber', lead: 'The biggest climb was', big: climber.name, kind: 'name',
      line: `${wrappedSigned(climber.delta)} rating points this year.` });
  }

  const duo = s.duos.filter((d) => d.games >= WRAPPED_MIN_PAIR)
    .sort((x, y) => y.wins - x.wins || (y.wins / y.games) - (x.wins / x.games) || x.names.join().localeCompare(y.names.join()))[0];
  if (duo && duo.wins > 0) {
    cards.push({ key: 'duo', lead: 'The duo to beat', big: wrappedList(duo.names), kind: 'name',
      line: `${duo.wins}–${duo.games - duo.wins} as partners.` });
  }

  // A rivalry is close: the trailing player won at least 30% of meetings.
  const trailing = (r) => Math.min(r.wins[r.names[0]], r.wins[r.names[1]]);
  const rivalry = s.rivals.filter((r) => r.games >= WRAPPED_MIN_RIVALRY && trailing(r) >= 0.3 * r.games)
    .sort((x, y) => y.games - x.games
      || Math.abs(x.wins[x.names[0]] - x.wins[x.names[1]]) - Math.abs(y.wins[y.names[0]] - y.wins[y.names[1]])
      || x.names.join().localeCompare(y.names.join()))[0];
  if (rivalry) {
    const [p, q] = rivalry.names;
    const wp = rivalry.wins[p]; const wq = rivalry.wins[q];
    const lead = wp === wq ? `All square at ${wp}–${wq}.` : `${wp > wq ? p : q} leads ${Math.max(wp, wq)}–${Math.min(wp, wq)}.`;
    cards.push({ key: 'rivalry', lead: 'The rivalry of the year', big: `${p} vs ${q}`, kind: 'name',
      line: `On opposite sides ${rivalry.games} times. ${lead}` });
  }

  const streak = s.roster.slice().sort((x, y) => y.best - x.best || (x.bestEnd || 0) - (y.bestEnd || 0))[0];
  if (streak && streak.best >= WRAPPED_MIN_STREAK) {
    cards.push({ key: 'streak', lead: 'The hottest streak', big: String(streak.best), kind: 'num',
      line: `wins in a row for ${streak.name}, ${wrappedDateRange(streak.bestStart, streak.bestEnd)}.` });
  }

  if (s.close > 0) {
    const tail = s.longest && s.longest.total > 22 ? ` The longest went ${s.longest.hi}–${s.longest.lo}.` : '';
    cards.push({ key: 'close', lead: 'Decided by just 2 points:', big: String(s.close), kind: 'num',
      line: `${s.close === 1 ? 'game' : 'games'}.${tail}` });
  }

  cards.push({ key: 'outro', lead: `That's a wrap on ${s.year}.`, big: 'See you on the court', kind: 'words',
    line: 'Pick a name below to see one player’s year.' });
  return cards;
}

function wrappedPlayerCards(s, name) {
  const p = s.players[name];
  if (!p) return [];
  const cards = [];
  cards.push({ key: 'p-games', lead: `${name} played`, big: String(p.games), kind: 'num',
    line: `${p.games === 1 ? 'game' : 'games'} in ${s.year}: ${p.wins} ${p.wins === 1 ? 'win' : 'wins'}, ${p.losses} ${p.losses === 1 ? 'loss' : 'losses'}.` });

  const place = s.regulars.findIndex((r) => r.name === name);
  cards.push({ key: 'p-winrate', lead: 'Games won', big: `${wrappedPct(p.wins, p.games)}%`, kind: 'num',
    line: place === 0 ? `The best in the league (players with ${s.minGames}+ games).`
      : place > 0 ? `${wrappedOrdinal(place + 1)} of ${s.regulars.length} players with ${s.minGames}+ games.`
        : `${p.wins} of ${p.games}. ${s.minGames}+ games puts you in the league rankings.` });

  const partner = Object.values(p.partners).sort((x, y) => y.games - x.games || y.wins - x.wins || x.name.localeCompare(y.name))[0];
  if (partner) {
    cards.push({ key: 'p-partner', lead: 'You partnered most with', big: partner.name, kind: 'name',
      line: `${partner.games} ${partner.games === 1 ? 'game' : 'games'} together, ${partner.wins}–${partner.games - partner.wins}.` });
  }

  const opps = Object.values(p.opps).filter((o) => o.games >= WRAPPED_MIN_PAIR);
  const nemesis = opps.filter((o) => o.wins * 2 < o.games)
    .sort((x, y) => (x.wins / x.games) - (y.wins / y.games) || (y.games - y.wins) - (x.games - x.wins) || x.name.localeCompare(y.name))[0];
  if (nemesis) {
    cards.push({ key: 'p-nemesis', lead: 'Your toughest opponent', big: nemesis.name, kind: 'name',
      line: `You went ${nemesis.wins}–${nemesis.games - nemesis.wins} against them.` });
  }
  const edge = opps.filter((o) => o.wins * 2 > o.games)
    .sort((x, y) => (y.wins / y.games) - (x.wins / x.games) || y.wins - x.wins || x.name.localeCompare(y.name))[0];
  if (edge) {
    cards.push({ key: 'p-edge', lead: 'You had the edge on', big: edge.name, kind: 'name',
      line: `${edge.wins}–${edge.games - edge.wins} against them.` });
  }

  if (p.hasDelta && Math.round(p.delta) !== 0) {
    cards.push({ key: 'p-climb', lead: 'Your rating moved', big: wrappedSigned(p.delta), kind: 'num',
      line: `points in ${s.year}.` });
  }

  if (p.best >= 2) {
    cards.push({ key: 'p-streak', lead: 'Your best run was', big: String(p.best), kind: 'num',
      line: `wins in a row, ${wrappedDateRange(p.bestStart, p.bestEnd)}.` });
  }

  const day = Object.values(p.days).sort((x, y) => y.games - x.games || y.wins - x.wins || x.date - y.date)[0];
  if (day && day.games >= 2) {
    cards.push({ key: 'p-day', lead: 'Your biggest day was', big: wrappedShortDate(day.date), kind: 'date',
      line: `${day.games} games, ${day.wins} ${day.wins === 1 ? 'win' : 'wins'}.` });
  }

  cards.push({ key: 'outro', lead: `That's ${name}'s ${s.year}.`, big: 'See you on the court', kind: 'words',
    line: 'Pick another name below, or the whole league.' });
  return cards;
}

// The whole review: cards for the league, or for one player if named.
function computeWrapped(games, opts) {
  const o = opts || {};
  const year = o.year || wrappedDefaultYear(games, o.now || new Date());
  const s = wrappedStats(games, year);
  const names = s.roster.map((p) => p.name).sort((x, y) => x.localeCompare(y));
  if (!s.games) return { year, names, cards: [], player: null };
  const player = o.player && s.players[o.player] ? o.player : null;
  return { year, names, player, cards: player ? wrappedPlayerCards(s, player) : wrappedLeagueCards(s) };
}

if (typeof module !== 'undefined') {
  module.exports = { computeWrapped, wrappedYears, wrappedDefaultYear, wrappedStats, wrappedSigned, wrappedOrdinal };
}
