// "Try the effects" (Phase 23): live-view.html?try=1 (the TV) and
// live-game.html?try=1 (the scorer) load this. One button per effect, on the
// real screens, with a made-up game that lives only on this page: the pages
// skip every league call that matters in this mode (VIEW_TRY / LIVE_TRY), so
// nothing is stored, shown on a TV, saved, or sent to anyone.
(() => {
  const onTv = typeof VIEW_TRY !== 'undefined' && VIEW_TRY;
  const NAMES = { sideA: ['Riley Brooks', 'Quinn Avery'], sideB: ['Morgan Ellis', 'Casey Rowe'] }; // made up
  const EFFECT_MS = 2300; // from one effect to the next in "Play all" (the TV's label stays up 1.6 s)
  let events = [];
  let id = 0;
  let running = false;

  const setup = () => ({ format: 'Doubles', ...NAMES, firstServingSide: 'A', target: 11, colors: { A: '#C8FF2E', B: '#2EE6FF' }, startedAt: Date.now(), oddsA: null });
  let current = setup();
  const state = () => replayLiveGame(current, events);

  // ---------- the two screens ----------
  let version = 0;
  const tvShow = (live) => { version += 1; apply({ live, version: 'try-' + version, updatedAt: new Date().toISOString() }); };
  const tvGame = () => tvShow({ requestId: 'try-' + id, setup: current, events: events.slice() });

  const screens = onTv ? {
    wait() { events = []; tvShow(null); },
    start() { tvGame(); },
    quiet() { fxClear(); shown = null; tvGame(); fxClear(); }, // draw it with no effect
    tap() { tvGame(); },
  } : {
    wait() { fxClear(); events = []; game = null; render(); },
    start() { liveGame(); render(); window.scrollTo(0, 0); playScorerStart(); },
    quiet() { fxClear(); liveGame(); render(); },
    tap(result) { game.events.pop(); events = game.events; lastTapAt = 0; startHold = null; tap(result); events = game.events; },
  };
  function liveGame() { game = { setup: current, events, requestId: 'try-' + id, saved: null, syncVersion: null, pendingOps: [] }; }

  // ---------- the buttons ----------
  function begin() { id += 1; current = setup(); events = []; screens.start(); }

  function ready() { // a game that's under way, with room to go
    const s = id ? state() : null;
    if (!s || s.over || s.scores.A > 8 || s.scores.B > 8 || (onTv ? screen !== 'live' : !game)) {
      id += 1; current = setup(); events = [];
      ['Point', 'Point', 'Point', 'Fault', 'Point', 'Point'].forEach((r) => events.push({ result: r, at: Date.now() }));
      screens.quiet();
    }
  }

  function rally(result, wantSideOut) {
    ready();
    if (result === 'Fault') {
      // Line up the right kind of fault first, without showing it.
      const next = () => { const a = state(), b = replayLiveGame(current, events.concat({ result: 'Fault', at: Date.now() })); return b.servingSide !== a.servingSide; };
      if (next() !== wantSideOut) { events.push({ result: 'Fault', at: Date.now() }); screens.quiet(); }
    }
    setTimeout(() => { events.push({ result, at: Date.now() }); screens.tap(result); }, 60);
  }

  const EFFECTS = {
    wait: ['Waiting', () => screens.wait()],
    start: ['Game starts', () => { if (onTv ? screen !== 'waiting' : game) { screens.wait(); setTimeout(begin, 450); } else begin(); }],
    point: ['Point', () => rally('Point')],
    fault: ['Fault', () => rally('Fault', false)],
    side: ['Side out', () => rally('Fault', true)],
  };

  async function playAll() {
    if (running) return;
    running = true;
    document.body.classList.add('try-running');
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    screens.wait(); await pause(3200);
    begin(); await pause(EFFECT_MS);
    for (const k of ['point', 'point', 'side', 'fault', 'side', 'point']) { EFFECTS[k][1](); await pause(EFFECT_MS); }
    running = false;
    document.body.classList.remove('try-running');
  }

  const other = onTv ? ['live-game.html?try=1', 'See the phone scorer'] : ['live-view.html?try=1', 'See the TV board'];
  const panel = document.createElement('div');
  panel.className = 'try-panel';
  panel.innerHTML = '<p>Trying the effects. This game is made up and nothing is saved or sent.</p>'
    + '<div class="try-buttons"><button type="button" data-try="all" class="try-all">Play all</button>'
    + Object.keys(EFFECTS).map((k) => `<button type="button" data-try="${k}">${EFFECTS[k][0]}</button>`).join('') + '</div>'
    + `<a href="${other[0]}">${other[1]}</a>`;
  // &hold=300 freezes the picture 300 ms into an effect (for screenshots).
  const holdAt = Number(new URLSearchParams(window.location.search).get('hold')) || 0;
  let holdTimer = null;
  function freeze() {
    fxLive.timers.forEach(clearTimeout);
    document.getAnimations().forEach((a) => a.pause());
    if (document.querySelector('.tv-intro')) fxLive.anims.forEach((a) => { a.currentTime = holdAt; }); // to the millisecond, however slow the machine
  }
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-try]');
    if (!b || running) return;
    if (b.dataset.try === 'all') { playAll(); return; }
    document.getAnimations().forEach((a) => { if (a.playState === 'paused') a.play(); });
    EFFECTS[b.dataset.try][1]();
    const lead = /^(wait|start)$/.test(b.dataset.try) ? 0 : 60; // rally() waits this long
    clearTimeout(holdTimer);
    if (holdAt) holdTimer = setTimeout(freeze, lead + holdAt);
  });
  document.body.appendChild(panel);
  document.body.classList.add('trying');
  if (fxReduced()) panel.querySelector('p').textContent = 'This device asks for reduced motion, so the effects are off. Turn that off to see them.';
  screens.wait();
  window.tryEffects = { EFFECTS, playAll }; // for the page test
})();
