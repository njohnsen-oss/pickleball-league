// Pickleballers Wrapped, the drawing (Phase 21). Turns the plain card data
// from js/wrapped-core.js into HTML. Every function here returns a string,
// so the look can change without touching the numbers (and the other way
// round). Colors, sizes and motion are in css/wrapped.css.

function wrEscape(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Player colors ----------
// The theme's team neons, given out in the order players first showed up in
// the league, so a player keeps the same color in every recap. After seven
// players the pairs flip: black first, neon second.

const WR_NEONS = ['--pb-team-lime', '--pb-team-cyan', '--pb-team-magenta', '--pb-team-blaze', '--pb-team-royal', '--pb-team-gold', '--pb-team-crimson'];

function wrappedTones(games) {
  const tones = {};
  let n = 0;
  (games || []).slice().sort((x, y) => new Date(x.Date) - new Date(y.Date)).forEach((g) => {
    [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].forEach((name) => {
      if (!name || tones[name]) return;
      tones[name] = { neon: `var(${WR_NEONS[n % WR_NEONS.length]})`, flip: Math.floor(n / WR_NEONS.length) % 2 === 1 };
      n += 1;
    });
  });
  return tones;
}

const WR_LEAGUE_TONE = { neon: 'var(--pb-team-chrome)', flip: true };

// ---------- Icons: one per nickname ----------

const WR_ICONS = {
  crown: '<path d="M3 8l4.6 4L12 5l4.4 7L21 8l-2 10.5H5z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.800V12l3.6 2.2" fill="none"/>',
  peak: '<path d="M2 20L9 7l3.6 6.400L15 9.6 22 20z"/>',
  flame: '<path d="M12.2 2.200c.8 4.2-5.2 6.2-5.2 12a5.2 5.2 0 0 0 10.4 0c0-2.6-1.5-4-2-6.2-.8 1.7-1.7 2.2-2.5 2.3.9-3.2.6-6.2-.7-8.100z"/>',
  bolt: '<path d="M13.5 2L4.5 13.800h6L9.2 22l9.3-12.400h-6.200z"/>',
  ice: '<path d="M12 2v20M3.340 7l17.320 10M20.660 7L3.340 17M9.5 3.800L12 6.200l2.5-2.400M9.5 20.200L12 17.800l2.5 2.400M3 10.400l3.4-.9-.9-3.400M21 13.600l-3.4.9.9 3.400M21 10.400l-3.4-.9.9-3.400M3 13.600l3.4.9-.9 3.4" fill="none"/>',
  pair: '<circle cx="8.6" cy="12" r="6"/><circle cx="15.4" cy="12" r="6"/>',
  solo: '<circle cx="12" cy="7.5" r="4.5"/><path d="M4 21c.6-4.4 3.9-7 8-7s7.4 2.6 8 7z"/>',
  flag: '<path d="M5 22V3" fill="none"/><path d="M5 3.500h14.500l-3.3 4.7 3.3 4.800H5z"/>',
  star: '<path d="M12 2.500l2.9 6.3 6.9.8-5.1 4.7 1.4 6.800L12 17.700l-6.1 3.4 1.4-6.800L2.2 9.600l6.9-.8z"/>',
  shield: '<path d="M12 2.200l8 3v6.200c0 5-3.4 8.6-8 10.4-4.6-1.8-8-5.4-8-10.400V5.200z"/>',
  target: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="1.2"/>',
  rise: '<path d="M12 2.500l8 9h-4.500V21h-7v-9.500H4z"/>',
  spark: '<path d="M12 2c.9 5.6 4.4 9.1 10 10-5.6.9-9.1 4.4-10 10-.9-5.6-4.4-9.1-10-10 5.6-.9 9.1-4.4 10-10z"/>',
  even: '<path d="M4 8.500h16M4 15.500h16" fill="none"/>',
  paddle: '<path d="M14.3 3.200a5.4 5.4 0 0 1 6.5 6.500c-.7 2.7-3 5.1-5.7 5.800l-2.2.2-4.6-4.6.2-2.200c.7-2.7 3.1-5 5.8-5.700z"/><path d="M10 14L4 20" fill="none"/>',
  ball: '<circle cx="12" cy="12" r="9.5"/><g class="wr-holes"><circle cx="12" cy="12" r="1.1"/><circle cx="8" cy="9.5" r="1.1"/><circle cx="16" cy="9.5" r="1.1"/><circle cx="8" cy="14.5" r="1.1"/><circle cx="16" cy="14.5" r="1.1"/><circle cx="12" cy="7" r="1.1"/><circle cx="12" cy="17" r="1.1"/></g>',
};

function wrIcon(name, cls) {
  return `<svg class="wr-icon ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${WR_ICONS[name] || WR_ICONS.ball}</svg>`;
}

// ---------- Pictures ----------

function wrBig(big) {
  const text = (big.pre || '') + big.n.toLocaleString('en-US');
  return `<p class="wr-big" style="--len:${text.length}" data-n="${big.n}" data-pre="${wrEscape(big.pre || '')}">${wrEscape(text)}</p>`;
}

// One ball per game (or serve): solid, or an empty ring.
function wrBalls(c) {
  const n = c.balls.length;
  const size = c.size === 'large' ? (n <= 8 ? 56 : n <= 15 ? 44 : 32) : n <= 12 ? 42 : n <= 30 ? 27 : n <= 60 ? 20 : n <= 120 ? 14 : n <= 220 ? 10 : 7;
  const step = Math.min(70, 1100 / n);
  return `<div class="wr-balls${size >= 26 ? ' has-holes' : ''}" role="img" aria-label="${wrEscape(c.alt || '')}" style="--size:${size}px;--step:${step.toFixed(1)}ms">`
    + c.balls.map((b, k) => `<i class="${b}" style="--k:${k}"></i>`).join('') + '</div>';
}

// Every game of the night in order: W, L, or a small dot when you sat out.
function wrStrip(c) {
  const labels = c.slots.some((x) => x.label);
  return `<ol class="wr-strip${labels ? ' has-times' : ''}">` + c.slots.map((x, k) => {
    const cls = x.result === 'W' ? 'w' : x.result === 'L' ? 'l' : 'x';
    const word = x.result === 'W' ? 'Won' : x.result === 'L' ? 'Lost' : 'Sat out';
    return `<li class="${cls}" style="--k:${k}"><span class="wr-slot"><span aria-hidden="true">${x.result || ''}</span></span>`
      + `<span class="wr-slot-time">${wrEscape(x.label || '')}<span class="visually-hidden"> ${word}</span></span></li>`;
  }).join('') + '</ol>';
}

// One stat for everyone, the player it's about in solid color.
function wrRank(c) {
  const values = c.rows.map((r) => r.value);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const zero = ((0 - min) / span) * 100;
  return '<ol class="wr-rank">' + c.rows.map((r, k) => {
    const width = Math.max(r.value === 0 ? 0 : 1.5, (Math.abs(r.value) / span) * 100);
    const left = r.value >= 0 ? zero : zero - width;
    return `<li class="${r.name === c.me ? 'is-me' : ''}" style="--k:${k}"><span class="wr-rank-name">${wrEscape(r.label)}</span>`
      + `<span class="wr-rank-track">${min < 0 ? `<i class="wr-zero" style="left:${zero.toFixed(1)}%"></i>` : ''}`
      + `<i class="wr-fill" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%;transform-origin:${r.value >= 0 ? 'left' : 'right'}"></i></span>`
      + `<span class="wr-rank-value">${wrEscape(r.text)}</span></li>`;
  }).join('') + '</ol>';
}

// Partners: a bar per partner, as long as the games together, solid for wins.
function wrPairs(c) {
  const most = Math.max(...c.rows.map((r) => r.games));
  return '<ul class="wr-pairs">' + c.rows.map((r, k) => `<li style="--k:${k}"><span class="wr-pair-name">${wrEscape(r.label)}</span><span class="wr-pair-record">${r.wins}–${r.games - r.wins}</span>`
    + `<span class="wr-pair-track" style="width:${Math.max(8, (r.games / most) * 100).toFixed(1)}%">${r.wins ? `<i class="on" style="flex-grow:${r.wins}"></i>` : ''}${r.games - r.wins ? `<i style="flex-grow:${r.games - r.wins}"></i>` : ''}</span></li>`).join('') + '</ul>';
}

// Opponents on either side of the net: their wins left, yours right.
function wrNet(c) {
  const most = Math.max(...c.rows.map((r) => Math.max(r.mine, r.theirs)), 1);
  return '<div class="wr-net"><div class="wr-net-ends" aria-hidden="true"><span>They won</span><span>You won</span></div><ul>'
    + c.rows.map((r, k) => `<li style="--k:${k}"><span class="wr-net-name">${wrEscape(r.label)}</span>`
      + `<span class="wr-net-half them"><b>${r.theirs}</b><i style="width:${((r.theirs / most) * 100).toFixed(1)}%"></i></span>`
      + `<span class="wr-net-half you"><i style="width:${((r.mine / most) * 100).toFixed(1)}%"></i><b>${r.mine}</b></span></li>`).join('') + '</ul></div>';
}

// The rating across the year: a line that draws itself, ending in the ball.
function wrPath(c) {
  const W = 320; const H = 150; const T = 14; const B = 24;
  const lo = Math.min(...c.path); const hi = Math.max(...c.path);
  const X = (i) => 6 + (i / (c.path.length - 1)) * (W - 20);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const pts = c.path.map((v, i) => `${X(i).toFixed(1)} ${Y(v).toFixed(1)}`);
  const line = 'M' + pts.join('L');
  const last = c.path.length - 1;
  return `<svg class="wr-viz wr-path" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating change from ${wrEscape(c.from)} to ${wrEscape(c.to)}">`
    + `<line class="wr-gridline" x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}"/>`
    + `<path class="wr-area" d="${line}L${X(last).toFixed(1)} ${H - B}L${X(0)} ${H - B}Z"/><path class="wr-line" d="${line}" pathLength="1"/>`
    + `<circle class="wr-end" cx="${X(last).toFixed(1)}" cy="${Y(c.path[last]).toFixed(1)}" r="7"/>`
    + `<text x="4" y="${H - 6}">${wrEscape(c.from)}</text><text x="${W - 4}" y="${H - 6}" text-anchor="end">${wrEscape(c.to)}</text></svg>`;
}

function wrRings(c) {
  const C = 2 * Math.PI * 40;
  return `<ul class="wr-rings n-${c.rings.length}">` + c.rings.map((r, k) => `<li style="--k:${k}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="wr-ring" cx="50" cy="50" r="40"/>`
    + `<circle class="wr-arc${r.pct <= 0 ? ' none' : ''}" cx="50" cy="50" r="40" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - r.pct)).toFixed(1)}"/><text x="50" y="59">${Math.round(r.pct * 100)}%</text></svg>`
    + `<span class="wr-ring-label">${wrEscape(r.label)}</span><span class="wr-ring-note">${wrEscape(r.note)}</span></li>`).join('') + '</ul>';
}

function wrSplit(c) {
  const total = c.a.n + c.b.n || 1;
  return `<div class="wr-split"><div class="wr-split-track"><i class="on" style="width:${((c.a.n / total) * 100).toFixed(1)}%"></i><i style="width:${((c.b.n / total) * 100).toFixed(1)}%"></i></div>`
    + `<div class="wr-split-ends"><span><b>${c.a.n.toLocaleString('en-US')}</b>${wrEscape(c.a.label)}</span><span><b>${c.b.n.toLocaleString('en-US')}</b>${wrEscape(c.b.label)}</span></div></div>`;
}

function wrScores(c) {
  return `<ul class="wr-scores${c.tall ? ' tall' : ''}">` + c.rows.map((r, k) => {
    const total = r.mine + r.theirs || 1;
    return `<li style="--k:${k}"><span class="wr-score-line"><b>${r.mine}–${r.theirs}</b>${r.when ? `<span>${wrEscape(r.when)}</span>` : ''}</span>`
      + `<span class="wr-score-track"><i class="${r.won ? 'on' : ''}" style="width:${((r.mine / total) * 100).toFixed(1)}%"></i><i class="${r.won ? '' : 'on'}" style="width:${((r.theirs / total) * 100).toFixed(1)}%"></i></span>`
      + `<span class="wr-score-who">${wrEscape(r.who)}</span></li>`;
  }).join('') + '</ul>';
}

function wrColumns(c) {
  const most = Math.max(...c.bars.map((b) => b.value), 1);
  return `<ol class="wr-columns" style="--n:${c.bars.length}">` + c.bars.map((b, k) => `<li class="${b.on ? 'on' : ''}" style="--k:${k}"><span class="wr-col-value">${b.value || ''}</span>`
    + `<i style="height:${((b.value / most) * 100).toFixed(1)}%"></i><span class="wr-col-label">${wrEscape(b.label)}</span></li>`).join('') + '</ol>';
}

// The night's rating move from zero, with everyone else as faint dots.
function wrShift(c) {
  const W = 320; const H = 84; const y = 46;
  const reach = Math.max(10, Math.abs(c.value), ...c.others.map(Math.abs)) * 1.12;
  const X = (v) => W / 2 + (v / reach) * (W / 2 - 12);
  const dir = c.value >= 0 ? 1 : -1;
  const tip = X(c.value);
  return `<svg class="wr-viz wr-shift" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your move next to everyone else’s"><line class="wr-axis" x1="6" x2="${W - 6}" y1="${y}" y2="${y}"/><line class="wr-axis" x1="${W / 2}" x2="${W / 2}" y1="${y - 9}" y2="${y + 9}"/>`
    + c.others.map((v) => `<circle class="wr-other" cx="${X(v).toFixed(1)}" cy="${y}" r="5"/>`).join('')
    + (Math.abs(tip - W / 2) > 16 ? `<line class="wr-arrow" x1="${W / 2}" x2="${(tip - dir * 9).toFixed(1)}" y1="${y}" y2="${y}" pathLength="1"/>` : '')
    + `<circle class="wr-end" cx="${tip.toFixed(1)}" cy="${y}" r="9"/><text x="${W / 2}" y="${H - 4}" text-anchor="middle">No change</text></svg>`;
}

// One game's score race. Our line solid, theirs faint, a dot on each point
// scored on this player's serve, and a tag on every run of three or more.
function wrTape(c) {
  const t = c.tape;
  const W = 320; const H = 190; const L = 6; const R = 96; const T = 30; const B = 10;
  const n = t.steps.length;
  const max = Math.max(t.mine.score, t.theirs.score);
  const X = (i) => L + (i / n) * (W - L - R);
  const Y = (v) => T + (H - T - B) * (1 - v / max);
  const path = (key) => `M${X(0)} ${Y(0).toFixed(1)}` + t.steps.map((s, i) => `H${X(i + 1).toFixed(1)}V${Y(s[key]).toFixed(1)}`).join('');
  let dots = '';
  const runs = [];
  let run = null;
  t.steps.forEach((s, i) => {
    if (!s.dot) { run = null; return; }
    dots += `<circle class="wr-dotpoint" cx="${X(i + 1).toFixed(1)}" cy="${Y(s.mine).toFixed(1)}" r="4.2"/>`;
    if (run && run.server === s.server) { run.n += 1; run.end = i; } else { run = { n: 1, start: i, end: i, server: s.server }; runs.push(run); }
  });
  const tags = runs.filter((r) => r.n >= 3).map((r) => {
    const label = `${r.n} straight`;
    const w = label.length * 6.3 + 16;
    const mid = (X(r.start + 1) + X(r.end + 1)) / 2;
    const x = Math.max(L, Math.min(W - R - w, mid - w / 2));
    const y = Math.max(2, Y(t.steps[r.end].mine) - 30);
    return `<g class="wr-tag"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="21" rx="10.5"/><text x="${(x + w / 2).toFixed(1)}" y="${(y + 14.5).toFixed(1)}" text-anchor="middle">${label}</text></g>`;
  }).join('');
  const lines = [5, 10, 15].filter((v) => v < max).map((v) => `<line class="wr-gridline" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>`).join('');
  // The two finishes often sit close together: stack their labels apart.
  const block = (side, cls) => {
    const names = side.label.length > 11 && side.label.includes(' & ') ? side.label.split(' & ').map((x, i) => (i === 0 ? x + ' &' : x)) : [side.label];
    return { cls, score: side.score, names, h: 26 + names.length * 13, y: Y(side.score) - 12 };
  };
  const mine = block(t.mine, ''); const theirs = block(t.theirs, 'dim');
  const [top, low] = t.mine.score >= t.theirs.score ? [mine, theirs] : [theirs, mine];
  top.y = Math.max(0, top.y);
  low.y = Math.max(low.y, top.y + top.h + 4);
  if (low.y + low.h > H) low.y = H - low.h;
  if (top.y + top.h > low.y) top.y = Math.max(0, low.y - top.h);
  const draw = (e) => `<g class="wr-finish ${e.cls}"><text class="wr-finish-score" x="${W - R + 10}" y="${(e.y + 21).toFixed(1)}">${e.score}</text>`
    + e.names.map((x, i) => `<text x="${W - R + 10}" y="${(e.y + 36 + i * 13).toFixed(1)}">${wrEscape(x)}</text>`).join('') + '</g>';
  return `<svg class="wr-viz wr-tape" viewBox="0 0 ${W} ${H}" role="img" aria-label="Score race: ${wrEscape(t.mine.label)} ${t.mine.score}, ${wrEscape(t.theirs.label)} ${t.theirs.score}">${lines}`
    + `<path class="wr-them" d="${path('theirs')}"/><path class="wr-line" d="${path('mine')}" pathLength="1"/>${dots}${tags}${draw(theirs)}${draw(mine)}</svg>`;
}

function wrGrid(c) {
  return '<dl class="wr-grid">' + c.cells.map(([k, v]) => `<div><dt>${wrEscape(k)}</dt><dd>${wrEscape(v)}</dd></div>`).join('') + '</dl>';
}

// ---------- Pictures of the weekly and monthly recaps (Phase 27) ----------

// Seven days side by side, a ball stacked up for every game: solid when won.
function wrDays(c) {
  const most = Math.max(1, ...c.days.map((d) => d.results.length));
  const size = most <= 4 ? 40 : most <= 6 ? 32 : most <= 9 ? 22 : most <= 14 ? 14 : 9;
  const total = c.days.reduce((n, d) => n + d.results.length, 0);
  let k = -1;
  return `<ol class="wr-days${size >= 22 ? ' has-holes' : ''}" style="--size:${size}px;--step:${Math.min(90, 1100 / Math.max(1, total)).toFixed(1)}ms">` + c.days.map((d) => {
    const won = d.results.filter((r) => r === 'W').length;
    const said = d.results.length ? `${won} won and ${d.results.length - won} lost` : 'no games';
    return `<li class="${d.results.length ? 'played' : ''}"><span class="wr-day-stack">${d.results.map((r) => { k += 1; return `<i class="${r === 'W' ? 'on' : 'off'}" style="--k:${k}"></i>`; }).join('')}</span>`
      + `<span class="wr-day-label">${wrEscape(d.label)}<span class="visually-hidden"> ${said}</span></span></li>`;
  }).join('') + '</ol>';
}

// A calendar with a ball on each day that had games, bigger for more games.
function wrCalendar(c) {
  const most = Math.max(1, ...c.days.map((d) => d.games || 0));
  let k = -1;
  return '<ol class="wr-calendar">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<li class="wr-cal-head" aria-hidden="true">${d}</li>`).join('')
    + c.days.map((d, i) => {
      const at = i === 0 && c.offset ? ` style="grid-column-start:${c.offset + 1}"` : '';
      if (!d.games) return `<li${at}><span class="wr-cal-day">${d.day}</span></li>`;
      k += 1;
      const size = (0.62 + 0.38 * (d.games / most)).toFixed(2);
      return `<li${at}><span class="wr-cal-ball ${d.on ? 'on' : 'off'}${d.top ? ' top' : ''}" style="--k:${k};--grow:${size}">${d.day}<span class="visually-hidden"> ${d.games === 1 ? '1 game' : d.games + ' games'}</span></span></li>`;
    }).join('') + '</ol>';
}

// This week or month next to the one before: a faint bar, then a solid one.
function wrChange(c) {
  return '<ul class="wr-change">' + c.rows.map((r, k) => {
    const most = r.outOf || Math.max(r.was, r.now, 1);
    const width = (v) => (v ? Math.max(3, (v / most) * 100) : 0).toFixed(1);
    return `<li style="--k:${k}"><span class="wr-change-name">${wrEscape(r.label)}</span>`
      + `<span class="wr-change-values"><span><span class="visually-hidden">was </span>${wrEscape(r.wasText)}</span><i aria-hidden="true"></i><b><span class="visually-hidden">now </span>${wrEscape(r.nowText)}</b></span>`
      + `<span class="wr-change-bars" aria-hidden="true"><i style="width:${width(r.was)}%"></i><i class="on" style="width:${width(r.now)}%"></i></span></li>`;
  }).join('') + '</ul>';
}

const WR_PICTURES = { balls: wrBalls, strip: wrStrip, rank: wrRank, pairs: wrPairs, net: wrNet, path: wrPath, rings: wrRings, split: wrSplit, scores: wrScores, columns: wrColumns, shift: wrShift, tape: wrTape, grid: wrGrid, days: wrDays, calendar: wrCalendar, change: wrChange };

// ---------- A whole card ----------

// tone: { neon, flip }. Cards swap between neon with black ink and black
// with neon ink; `flip` starts on black.
function wrCard(card, i, total, tone, actions) {
  const dark = (i % 2 === 1) !== Boolean(tone.flip);
  const attrs = `class="wr-card ${dark ? 'wr-dark' : 'wr-neon'} wr-is-${card.kind}" data-key="${wrEscape(card.key)}" style="--neon:${tone.neon}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${total}"`;
  const kicker = card.kicker ? `<p class="wr-kicker">${wrEscape(card.kicker)}</p>` : '';
  if (card.kind === 'title') {
    return `<article ${attrs}>${wrIcon(card.icon, 'wr-watermark')}<div class="wr-inner"><div class="wr-stack">${kicker}`
      + `<h2 class="wr-name" style="--len:${Math.max(4, card.name.length)}">${wrEscape(card.name)}</h2><p class="wr-persona">${wrEscape(card.persona)}</p></div><p class="wr-hint">Tap or swipe to start</p></div></article>`;
  }
  const picture = WR_PICTURES[card.kind] ? WR_PICTURES[card.kind](card) : '';
  return `<article ${attrs}${card.party ? ' data-party="1"' : ''}><div class="wr-inner"><div class="wr-stack">${kicker}`
    + (card.big ? wrBig(card.big) : '') + (card.unit ? `<p class="wr-unit">${wrEscape(card.unit)}</p>` : '')
    + (card.head ? `<h2 class="wr-head">${wrEscape(card.head)}</h2>` : '')
    + picture
    + (card.text ? `<p class="wr-text">${wrEscape(card.text)}</p>` : '')
    + (card.kind === 'end' ? `<div class="wr-actions">${actions || ''}</div>` : '')
    + '</div></div></article>';
}

if (typeof module !== 'undefined') module.exports = { wrCard, wrappedTones, wrEscape, wrIcon, WR_ICONS, WR_LEAGUE_TONE };
