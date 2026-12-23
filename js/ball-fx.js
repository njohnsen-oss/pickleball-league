// The 3D neon ball and the live effects (Phase 23), shared by the TV
// (live-view.js) and the scorer (live-game.js). Looks in css/ball-fx.css.
//
//   fxGameStart   the ball flies across and the board builds behind it
//   fxPointWon    a burst from the score that just went up
//   fxServeSwitch the board slides and the ball rolls to the side now serving
//   fxFault       a quick shake with one red flash
//
// Rules every effect keeps:
//   - It only draws. Scoring never waits for it, and an error in here can't
//     reach the scorer (fxSafe).
//   - It's over in under a second and never covers a score.
//   - It can't be tapped, and the Point and Fault buttons never move.
//   - It's skipped when the phone or TV asks for reduced motion.
//   - The next tap clears whatever is still running (fxClear).

function fxReduced() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function fxSafe(run) {
  if (fxReduced() || !document.body.animate) return;
  try { run(); } catch (err) { console.warn('Effect skipped:', err && err.message); }
}

// The turning ball. Size it with --ball on the element or a parent.
function ball3dHtml(className = '') {
  return `<span class="ball3d${className ? ' ' + className : ''}" aria-hidden="true"><i></i></span>`;
}

const fxLive = { nodes: new Set(), timers: new Set(), anims: new Set() };

function fxClear() {
  fxLive.timers.forEach(clearTimeout);
  fxLive.anims.forEach((a) => a.cancel());
  fxLive.nodes.forEach((n) => n.remove());
  fxLive.timers.clear(); fxLive.anims.clear(); fxLive.nodes.clear();
}

function fxLater(run, ms) {
  const t = setTimeout(() => { fxLive.timers.delete(t); fxSafe(run); }, ms);
  fxLive.timers.add(t);
}

function fxAnimate(el, frames, options) {
  const a = el.animate(frames, options);
  fxLive.anims.add(a);
  const done = () => fxLive.anims.delete(a);
  a.onfinish = done; a.oncancel = done;
  return a;
}

// Puts a node on the page and takes it away again after ms.
function fxNode(host, className, html, ms) {
  const el = document.createElement('div');
  el.className = 'fx ' + className;
  el.setAttribute('aria-hidden', 'true');
  if (html) el.innerHTML = html;
  host.appendChild(el);
  fxLive.nodes.add(el);
  const t = setTimeout(() => { el.remove(); fxLive.nodes.delete(el); fxLive.timers.delete(t); }, ms);
  fxLive.timers.add(t);
  return el;
}

// ---------- a game starts ----------
//
// pieces: the parts of the board, already drawn in place. Each one lands as
// the ball passes over it. opts.paddle: the TV's paddle hits the ball first.
const FX_START_MS = 960;

function fxGameStart(pieces, opts = {}) {
  fxSafe(() => {
    fxClear();
    const W = window.innerWidth, H = window.innerHeight;
    const size = Math.round(Math.min(W, H) * (opts.paddle ? 0.24 : 0.3));
    const hit = opts.paddle ? 170 : 0; // ms until the ball leaves
    const flight = opts.paddle ? 500 : 560;
    const from = opts.paddle ? [W * 0.1, H * 0.62] : [-size, H * 0.5];
    const to = [W + size, H * (opts.paddle ? 0.34 : 0.3)];
    const lift = H * 0.07;
    const at = (p) => [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p - Math.sin(p * Math.PI) * lift];

    const layer = fxNode(document.body, 'fx-start', (opts.paddle && typeof paddleSvg === 'function' ? '<div class="fx-paddle-hit">' + paddleSvg() + '</div>' : '')
      + '<div class="fx-flyer"><span class="fx-trail"></span>' + ball3dHtml('fast') + '</div>', FX_START_MS + 40);
    layer.style.setProperty('--ball', size + 'px');

    const flyer = layer.querySelector('.fx-flyer');
    const steps = [0, 0.25, 0.5, 0.75, 1];
    const place = (p) => { const [x, y] = at(p); return `translate(${(x - size / 2).toFixed(1)}px, ${(y - size / 2).toFixed(1)}px)`; };
    fxAnimate(flyer, steps.map((p) => ({ offset: p, transform: place(p) })), { duration: flight, delay: hit, fill: 'both', easing: 'linear' });
    if (opts.paddle) {
      fxAnimate(flyer, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, fill: 'both' });
      const pH = Math.round(H * 0.5), pW = Math.round(pH * 0.45);
      const paddle = layer.querySelector('.fx-paddle-hit');
      Object.assign(paddle.style, { width: pW + 'px', height: pH + 'px', left: Math.round(from[0] - pW * 0.72) + 'px', top: Math.round(from[1] - pH * 0.3) + 'px' });
      fxAnimate(paddle, [
        { offset: 0, transform: `translate(${-W * 0.16}px, ${H * 0.3}px) rotate(-70deg)`, opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
        { offset: 0.36, transform: 'translate(0, 0) rotate(4deg)', opacity: 1, easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)' }, // contact
        { offset: 0.58, transform: `translate(${W * 0.03}px, ${-H * 0.03}px) rotate(26deg)`, opacity: 1, easing: 'ease-in' },
        { offset: 1, transform: `translate(${-W * 0.12}px, ${H * 0.4}px) rotate(-10deg)`, opacity: 0 },
      ], { duration: hit / 0.36, fill: 'both' });
      fxLater(() => fxRing(layer, from[0], from[1], size * 0.9, 'var(--pb-lime-hi)', 320), hit);
    }
    fxAnimate(layer.querySelector('.fx-trail'), [
      { transform: 'scaleX(0)', opacity: 0 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.25 }, { transform: 'scaleX(1)', opacity: 0.9 },
    ], { duration: flight, delay: hit, fill: 'both' });

    const land = 260;
    pieces.filter(Boolean).forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const across = Math.min(1, Math.max(0, (r.left + r.width / 2 - from[0]) / (to[0] - from[0])));
      const down = Math.min(1, Math.max(0, r.top / H)) * 90; // stacked parts land top to bottom
      const delay = Math.min(FX_START_MS - land, hit + flight * across + down);
      fxAnimate(el, [
        { opacity: 0, transform: 'translateY(26px) scale(0.94)' },
        { opacity: 1, transform: 'translateY(-4px) scale(1.012)', offset: 0.65 },
        { opacity: 1, transform: 'none' },
      ], { duration: land, delay, fill: 'backwards', easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    });
  });
}

function fxRing(host, x, y, size, color, ms, delay = 0) {
  const ring = document.createElement('span');
  ring.className = 'fx-ring';
  Object.assign(ring.style, { left: (x - size / 2) + 'px', top: (y - size / 2) + 'px', width: size + 'px', height: size + 'px', borderColor: color });
  host.appendChild(ring);
  fxAnimate(ring, [{ transform: 'scale(0.35)', opacity: 1 }, { transform: 'scale(1.2)', opacity: 0.8, offset: 0.5 }, { transform: 'scale(1.7)', opacity: 0 }], { duration: ms, delay, fill: 'both', easing: 'cubic-bezier(0.15, 0.7, 0.3, 1)' });
}

// ---------- a point is won ----------
//
// card: the winning side's card. scoreEl: the number the burst comes from. The
// burst sits behind the names and the number (z-index in css/ball-fx.css).
const FX_POINT_MS = 780;

function fxPointWon(card, scoreEl, color) {
  fxSafe(() => {
    const box = card.getBoundingClientRect(), s = scoreEl.getBoundingClientRect();
    if (!box.width) return;
    const cx = s.left + s.width / 2 - box.left - card.clientLeft, cy = s.top + s.height / 2 - box.top - card.clientTop;
    const reach = Math.max(box.width, box.height) * 0.62;
    const unit = Math.max(8, Math.min(box.width, box.height) * 0.075);
    const host = fxNode(card, 'fx-burst', '', FX_POINT_MS + 40);
    const tint = color || 'var(--pb-lime)';
    fxRing(host, cx, cy, reach * 0.95, tint, 520);
    fxRing(host, cx, cy, reach * 0.95, 'var(--pb-lime-hi)', 560, 110);
    const n = 18;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2 + (i % 2 ? 0.12 : -0.05);
      const isBall = i % 3 === 0;
      const bit = document.createElement('span');
      bit.className = isBall ? 'fx-bit fx-bit-ball' : 'fx-bit';
      const w = isBall ? unit * 1.7 : unit * (1.7 + (i % 2) * 0.9), h = isBall ? w : unit * 0.36;
      Object.assign(bit.style, { width: w + 'px', height: h + 'px', left: (cx - w / 2) + 'px', top: (cy - h / 2) + 'px' });
      if (!isBall) bit.style.background = i % 3 === 1 ? tint : 'var(--pb-lime-hi)';
      host.appendChild(bit);
      const far = reach * (isBall ? 0.78 : 0.62 + (i % 4) * 0.09);
      const move = (d, drop) => `translate(${(Math.cos(a) * d).toFixed(1)}px, ${(Math.sin(a) * d + drop).toFixed(1)}px) rotate(${isBall ? Math.round(a * 60) : Math.round((a * 180) / Math.PI)}deg)`;
      fxAnimate(bit, [
        { transform: move(reach * 0.12, 0) + ' scale(0.4)', opacity: 0 },
        { transform: move(far * 0.5, 0) + ' scale(1)', opacity: 1, offset: 0.22 },
        { transform: move(far * 0.85, isBall ? reach * 0.03 : 0) + ' scale(1)', opacity: 1, offset: 0.62 },
        { transform: move(far, isBall ? reach * 0.16 : 0) + ` scale(${isBall ? 0.8 : 0.3})`, opacity: 0 },
      ], { duration: FX_POINT_MS - (i % 3) * 60, fill: 'both', easing: 'linear' });
    }
  });
}

// ---------- the serve changes sides ----------
//
// The whole board leans toward the side that serves next and springs back,
// while the ball rolls from the old server's "Serving" sign to the new one's.
const FX_SWITCH_MS = 620;

function fxServeSwitch(board, fromPill, toPill) {
  fxSafe(() => {
    const b = board.getBoundingClientRect(), f = fromPill.getBoundingClientRect(), t = toPill.getBoundingClientRect();
    if (!b.width || !t.width) return;
    const dir = t.left > f.left ? 1 : -1;
    const lean = Math.min(44, b.width * 0.028) * dir;
    // Not the "Side out" label, which has its own motion.
    Array.from(board.children).filter((el) => !el.matches('.fx, .tv-flash')).forEach((el, i, all) => {
      const order = dir > 0 ? i : all.length - 1 - i;
      fxAnimate(el, [
        { transform: 'none', easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
        { transform: `translateX(${lean.toFixed(1)}px)`, offset: 0.36, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
        { transform: `translateX(${(-lean * 0.28).toFixed(1)}px)`, offset: 0.72, easing: 'ease-out' },
        { transform: 'none' },
      ], { duration: FX_SWITCH_MS - 60, delay: Math.min(60, order * 25) });
    });
    const size = Math.max(18, t.height * 1.15);
    const y = t.top + t.height / 2 - b.top - size / 2;
    const x0 = f.left + f.width / 2 - b.left - size / 2, x1 = t.left + t.width / 2 - b.left - size / 2;
    const roller = fxNode(board, 'fx-roller', ball3dHtml('fast'), FX_SWITCH_MS + 40);
    roller.style.setProperty('--ball', size + 'px');
    fxAnimate(roller, [
      { transform: `translate(${x0.toFixed(1)}px, ${y.toFixed(1)}px) scale(0.5)`, opacity: 0 },
      { transform: `translate(${(x0 + (x1 - x0) * 0.12).toFixed(1)}px, ${y.toFixed(1)}px) scale(1)`, opacity: 1, offset: 0.16 },
      { transform: `translate(${(x0 + (x1 - x0) * 0.9).toFixed(1)}px, ${y.toFixed(1)}px) scale(1)`, opacity: 1, offset: 0.8 },
      { transform: `translate(${x1.toFixed(1)}px, ${y.toFixed(1)}px) scale(0.6)`, opacity: 0 },
    ], { duration: FX_SWITCH_MS, fill: 'both', easing: 'cubic-bezier(0.45, 0, 0.3, 1)' });
  });
}

// ---------- a fault ----------
//
// One red flash around the edge of the screen (the middle stays clear, so the
// score is readable all the way through) and a shake of the given parts.
const FX_FAULT_MS = 420;

function fxFault(parts, px = 7) {
  fxSafe(() => {
    const flash = fxNode(document.body, 'fx-red', '', FX_FAULT_MS + 40);
    fxAnimate(flash, [{ opacity: 0 }, { opacity: 1, offset: 0.16 }, { opacity: 0.75, offset: 0.4 }, { opacity: 0 }], { duration: FX_FAULT_MS, fill: 'both', easing: 'ease-out' });
    const k = (n) => ((n * px) / 8).toFixed(1) + 'px';
    const frames = [[0, 0], [-8, 2], [7, -3], [-6, 3], [4, -2], [-2, 1], [0, 0]].map(([x, y]) => ({ transform: `translate(${k(x)}, ${k(y)})` }));
    parts.filter(Boolean).forEach((el) => fxAnimate(el, frames, { duration: 340, easing: 'linear' }));
  });
}
