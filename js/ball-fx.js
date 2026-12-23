// The 3D neon ball and the live effects (Phase 23), shared by the TV
// (live-view.js) and the scorer (live-game.js). Looks in css/ball-fx.css.
//
//   fxPaddleStart the paddle hits the ball into the screen, then the game shows
//   fxPointWon    a burst from the score that just went up
//   fxServeSwitch the board slides and the ball rolls to the side now serving
//   fxFault       a quick shake with one red flash
//
// Rules every effect keeps:
//   - It only draws. Scoring never waits for it, and an error in here can't
//     reach the scorer (fxSafe).
//   - It's over in under a second and never covers a score. (The game start is
//     1.2 s, as it always was on the TV: there's no score to read yet.)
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
// The TV's game start, since before Phase 23 (the ball got its 3D look then),
// and the scorer's too. 1.2s total, drawn over the already rendered scoreboard:
//   0-250ms    paddle sweeps in from the bottom right and strikes the ball
//   250-450ms  paddle follows through and recoils
//   250-800ms  ball flies at the camera (scale 1 -> 50) with a ghost trail
//   700-950ms  neon covers the screen
//   950-1200ms neon fades away to reveal the live game
// opts.stage: a dark stage behind it until the neon covers (the scorer; the TV
// keeps its standby screen up instead).
const FX_START_MS = 1200;

// The ball and its three ghosts. Loaded with the page and used again for every
// start: a picture made on the spot shows up a moment late in Safari.
const fxCloseUps = [0, 1, 2, 3].map(() => {
  const img = new Image();
  img.alt = '';
  img.decoding = 'sync';
  img.src = 'theme/textures/ball-close.webp';
  return img;
});

function fxPaddleStart(opts = {}) {
  fxSafe(() => {
    fxClear();
    const W = window.innerWidth, H = window.innerHeight, T = FX_START_MS;
    const layer = fxNode(document.body, 'tv-intro', (opts.stage ? '<div class="tv-intro-stage"></div>' : '')
      + '<div class="tv-intro-paddle">' + paddleSvg() + '</div>'
      + [3, 2, 1].map((n) => `<div class="tv-intro-ball ghost g${n}"></div>`).join('')
      + '<div class="tv-intro-ball"></div>'
      + '<div class="tv-intro-flood"></div>', T + 80);

    const b = Math.round(Math.min(W, H) * 0.09);
    const hitX = W * 0.58, hitY = H * 0.52; // where paddle meets ball
    const pH = Math.round(H * 0.68), pW = Math.round(pH * 135 / 300);
    const paddle = layer.querySelector('.tv-intro-paddle');
    Object.assign(paddle.style, { width: pW + 'px', height: pH + 'px', left: (hitX - pW * 0.5) + 'px', top: (hitY - pH * (90 / 300)) + 'px' });
    // Pivot at the grip, like a wrist swing.
    paddle.style.transformOrigin = `50% ${(280 / 300) * 100}%`;
    fxAnimate(paddle, [
      { offset: 0, transform: `translate(${W * 0.45}px, ${H * 0.7}px) rotate(-55deg)`, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      { offset: 0.21, transform: 'translate(0, 0) rotate(6deg)', easing: 'cubic-bezier(0.3, 0, 0.3, 1)' }, // contact, slight overshoot
      { offset: 0.3, transform: `translate(${-W * 0.02}px, ${-H * 0.01}px) rotate(14deg)`, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' }, // follow-through
      { offset: 0.38, transform: 'translate(0, 0) rotate(-3deg)', easing: 'ease-out' }, // recoil
      { offset: 0.6, transform: `translate(${W * 0.2}px, ${H * 0.5}px) rotate(20deg)`, opacity: 1, easing: 'ease-in' },
      { offset: 0.75, transform: `translate(${W * 0.35}px, ${H * 0.8}px) rotate(30deg)`, opacity: 0 },
      { offset: 1, opacity: 0 },
    ], { duration: T, fill: 'forwards' });

    // Ball: waits at the contact point, then flies at the camera toward the
    // center. It's a picture, so it's laid out big and starts scaled down
    // (z times): the browser then draws it sharp when it's close, not from a
    // small copy. On screen it still goes from b to 50 times b. The ghosts are
    // a blur, so a smaller copy does for them (less work for a TV stick).
    const ballFrames = (at) => [
      { offset: 0, transform: at(hitX, hitY, 1, 0), opacity: 0 },
      { offset: 0.08, opacity: 1 },
      { offset: 0.21, transform: at(hitX, hitY, 1, 0), easing: 'cubic-bezier(0.55, 0, 1, 0.45)' },
      { offset: 0.67, transform: at(W / 2, H / 2, 50, 320), opacity: 1 },
      { offset: 0.8, transform: at(W / 2, H / 2, 50, 340), opacity: 0 },
      { offset: 1, opacity: 0 },
    ];
    layer.querySelectorAll('.tv-intro-ball').forEach((el) => {
      const ghost = el.classList.contains('ghost') ? Number(el.className.match(/g(\d)/)[1]) : 0;
      const k = [1, 0.45, 0.25, 0.12][ghost]; // ghosts trail behind, fainter, as a motion blur
      const z = Math.max(1, Math.min(12, 1200 / b) / (ghost ? 4 : 1)), big = b * z;
      el.style.width = el.style.height = big + 'px';
      el.appendChild(fxCloseUps[ghost]);
      const at = (x, y, scale, turn) => `translate(${x - big / 2}px, ${y - big / 2}px) scale(${scale / z}) rotate(${turn}deg)`;
      fxAnimate(el, ballFrames(at).map((fr) => (fr.opacity == null ? fr : { ...fr, opacity: fr.opacity * k })), { duration: T, delay: ghost * 28, fill: 'both' });
    });

    fxAnimate(layer.querySelector('.tv-intro-flood'), [
      { offset: 0, opacity: 0 }, { offset: 0.58, opacity: 0 },
      { offset: 0.7, opacity: 1 }, { offset: 0.79, opacity: 1, easing: 'ease-in-out' },
      { offset: 1, opacity: 0 },
    ], { duration: T, fill: 'forwards' });
    if (opts.stage) fxAnimate(layer.querySelector('.tv-intro-stage'), [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: T * 0.72, fill: 'both' });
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
    // Added to the court's own shake (playFaultAnimation), not in place of it.
    parts.filter(Boolean).forEach((el) => fxAnimate(el, frames, { duration: 340, easing: 'linear', composite: 'add' }));
  });
}
