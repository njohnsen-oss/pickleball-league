// operator.html (Phase 19): the plan switcher. The operator gives any
// account or league a plan for free (a comp plan, the stand-in for a paid
// plan until Stripe), ends or resets trials, and adds, changes or removes
// anyone's role in any league. The league function checks the operator flag
// on every call; this page only draws what it returns.
// Phase 25: a reason and an end date for each comp plan, totals, a search
// box, and deleted leagues to bring back.

const $ = (id) => document.getElementById(id);
const PLANS = [['', 'No comp (own plan)'], ['free', 'Free'], ['lite', 'Lite'], ['pro', 'Pro'], ['club', 'Club']];
const LEAGUE_PLANS = [['', 'No comp (owner’s plan)'], ['lite', 'Lite'], ['pro', 'Pro'], ['club', 'Club']];
const ROLES = [['', 'Not in league'], ['owner', 'Owner'], ['admin', 'Admin'], ['scorer', 'Scorer'], ['player', 'Player']];

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showStatus(text, kind) {
  const el = $('op-status');
  el.style.display = text ? 'block' : 'none';
  el.className = 'status' + (kind ? ' ' + kind : '');
  el.textContent = text || '';
}

function select(options, value, label) {
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', label);
  options.forEach(([v, text]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = text;
    sel.appendChild(o);
  });
  sel.value = value || '';
  return sel;
}

let data = null;

function nameOf(userId) {
  const a = data.accounts.find((x) => x.userId === userId);
  return a ? a.label || a.email : 'Unknown account';
}

async function run(action, payload, done) {
  try {
    data = await apiPost(action, payload);
    render();
    showStatus(done, 'success');
    // Plans and roles show on every page: forget the old answers.
    invalidateAllCache();
    Object.keys(localStorage).filter((k) => k.indexOf('pickleballLeagueInfo:') === 0).forEach((k) => localStorage.removeItem(k));
  } catch (err) {
    showStatus(err.message, 'error');
    render();
  }
}

// ---------- Why a plan was given, and until when (Phase 25) ----------

const FOUNDING_SLUG = DEFAULT_LEAGUE_SLUG; // its plan never ends

// An end date is the last day of the plan, by the operator's own clock here.
function dayOf(iso) {
  return iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : '';
}

function shortDay(iso) {
  return iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : '';
}

function compNote(x) {
  if (!x.compPlan) return '';
  const over = x.compUntil && Date.parse(x.compUntil) <= Date.now();
  return (x.compReason || 'No reason given') + (x.compUntil ? (over ? ' · ended ' : ' · until ') + shortDay(x.compUntil) : ' · no end date');
}

// A small form under a comped account or league. Saving keeps its plan.
function compForm(x, name, noEnd, save) {
  const form = document.createElement('div');
  form.className = 'op-comp';
  if (!x.compPlan) return form;
  const field = (labelText, input) => {
    const label = document.createElement('label');
    label.textContent = labelText;
    label.appendChild(input);
    form.appendChild(label);
    return input;
  };
  const reason = field('Reason', Object.assign(document.createElement('input'), { type: 'text', maxLength: 120, value: x.compReason || '', placeholder: 'Founding member' }));
  reason.setAttribute('aria-label', 'Reason for ' + name);
  let until = null;
  if (noEnd) {
    form.insertAdjacentHTML('beforeend', '<p class="field-help">No end date: it’s the founding league.</p>');
  } else {
    until = field('Last day (empty for no end)', Object.assign(document.createElement('input'), { type: 'date', value: dayOf(x.compUntil) }));
    until.setAttribute('aria-label', 'Last day for ' + name);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn small';
  btn.textContent = 'Save';
  btn.disabled = true;
  btn.setAttribute('aria-label', 'Save the reason and last day for ' + name);
  const changed = () => { btn.disabled = false; };
  reason.addEventListener('input', changed);
  if (until) until.addEventListener('input', changed);
  btn.addEventListener('click', () => save({ plan: x.compPlan, reason: reason.value, ...(until ? { until: until.value || null } : {}) }));
  form.appendChild(btn);
  return form;
}

function matches(...words) {
  const q = $('op-search').value.trim().toLowerCase();
  return !q || words.some((w) => String(w || '').toLowerCase().indexOf(q) !== -1);
}

function renderAccounts() {
  const box = $('op-accounts');
  box.innerHTML = '';
  data.accounts.filter((a) => matches(a.label, a.email)).forEach((a) => {
    const row = document.createElement('div');
    row.className = 'op-row';
    const trial = a.trialActive ? 'Pro trial until ' + new Date(a.trialEndsAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : a.trialEndsAt ? 'Trial used' : 'Trial not used';
    row.innerHTML = '<div><strong>' + esc(a.label || a.email) + '</strong>'
      + (a.isTest ? ' <span class="plan-badge">test</span>' : '') + (a.isOperator ? ' <span class="plan-badge">operator</span>' : '')
      + '<div class="field-help">' + esc(a.label ? a.email : '') + ' Plan now: <span class="plan-badge plan-' + esc(a.plan) + '">' + esc(a.plan) + '</span> · ' + esc(trial) + (a.compPlan ? '<br />' + esc(compNote(a)) : '') + '</div></div>';
    const actions = document.createElement('div');
    actions.className = 'member-actions';
    const sel = select(PLANS, a.compPlan, 'Comp plan for ' + (a.label || a.email));
    sel.addEventListener('change', () => run('opSetAccountPlan', { userId: a.userId, plan: sel.value || null }, (a.label || a.email) + ': plan saved.'));
    actions.appendChild(sel);
    const trialBtn = document.createElement('button');
    trialBtn.type = 'button';
    trialBtn.className = 'btn small secondary';
    trialBtn.textContent = a.trialActive ? 'End trial' : 'Reset trial';
    trialBtn.addEventListener('click', () => run('opSetAccountPlan', { userId: a.userId, plan: a.compPlan, endTrial: a.trialActive, resetTrial: !a.trialActive }, a.trialActive ? 'Trial ended.' : 'Trial reset: their next new league starts 14 days of Pro.'));
    actions.appendChild(trialBtn);
    row.appendChild(actions);
    row.appendChild(compForm(a, a.label || a.email, false, (patch) => run('opSetAccountPlan', { userId: a.userId, ...patch }, (a.label || a.email) + ': reason and last day saved.')));
    box.appendChild(row);
  });
}

function renderLeagues() {
  const box = $('op-leagues');
  box.innerHTML = '';
  data.leagues.filter((l) => matches(l.name, l.slug, l.ownerUserId && nameOf(l.ownerUserId), l.ownerUserId && (data.accounts.find((a) => a.userId === l.ownerUserId) || {}).email)).forEach((l) => {
    const card = document.createElement('div');
    card.className = 'op-league';
    card.innerHTML = '<div class="op-row"><div><strong>' + esc(l.name) + '</strong> <span class="plan-badge plan-' + esc(l.plan) + '">' + esc(l.plan) + '</span>'
      + '<div class="field-help">/' + esc(l.slug) + ' · ' + (l.isPublic ? 'public' : 'private') + (l.archived ? ' · archived' : l.readOnly ? ' · read-only' : '') + ' · ' + l.players + ' players · owner ' + esc(l.ownerUserId ? nameOf(l.ownerUserId) : 'none') + (l.compPlan ? '<br />' + esc(compNote(l)) : '') + '</div></div></div>';
    const top = card.querySelector('.op-row');
    const actions = document.createElement('div');
    actions.className = 'member-actions';
    const sel = select(LEAGUE_PLANS, l.compPlan, 'Comp plan for ' + l.name);
    sel.addEventListener('change', () => run('opSetLeaguePlan', { slug: l.slug, plan: sel.value || null }, l.name + ': plan saved.'));
    actions.appendChild(sel);
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn small secondary';
    open.textContent = 'Open';
    open.addEventListener('click', () => { setCurrentLeague(l.slug); window.location.href = 'index.html'; });
    actions.appendChild(open);
    top.appendChild(actions);
    top.appendChild(compForm(l, l.name, l.slug === FOUNDING_SLUG, (patch) => run('opSetLeaguePlan', { slug: l.slug, ...patch }, l.name + ': reason and last day saved.')));

    const members = document.createElement('div');
    members.className = 'member-list';
    l.members.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'member-row';
      row.innerHTML = '<div>' + esc(m.label || m.email) + (m.playerName ? '<div class="field-help">Plays as ' + esc(m.playerName) + '</div>' : '') + '</div>';
      const r = select(ROLES, m.role, 'Role for ' + (m.label || m.email) + ' in ' + l.name);
      r.addEventListener('change', () => run('opSetRole', { slug: l.slug, userId: m.userId, role: r.value || null }, 'Role saved.'));
      row.appendChild(r);
      members.appendChild(row);
    });
    // Add someone who isn't in the league yet.
    const add = document.createElement('div');
    add.className = 'member-row';
    const others = data.accounts.filter((a) => !l.members.some((m) => m.userId === a.userId));
    if (others.length) {
      const who = select([['', 'Add someone…']].concat(others.map((a) => [a.userId, a.label || a.email])), '', 'Account to add to ' + l.name);
      const role = select(ROLES.slice(2), 'player', 'Their role');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.textContent = 'Add';
      btn.addEventListener('click', () => { if (who.value) run('opSetRole', { slug: l.slug, userId: who.value, role: role.value }, 'Added.'); });
      add.appendChild(who);
      add.appendChild(role);
      add.appendChild(btn);
      members.appendChild(add);
    }
    card.appendChild(members);
    box.appendChild(card);
  });
}

function renderDeleted() {
  const gone = data.deleted || [];
  $('op-deleted-card').style.display = gone.length ? '' : 'none';
  const box = $('op-deleted');
  box.innerHTML = '';
  gone.forEach((l) => {
    const row = document.createElement('div');
    row.className = 'op-row';
    row.innerHTML = '<div><strong>' + esc(l.name) + '</strong><div class="field-help">/' + esc(l.slug) + ' · owner ' + esc(l.ownerUserId ? nameOf(l.ownerUserId) : 'none') + ' · gone for good on ' + esc(shortDay(l.goneAt)) + '</div></div>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small';
    btn.textContent = 'Bring back';
    btn.addEventListener('click', () => run('opRestoreLeague', { slug: l.slug }, l.name + ' is back.'));
    row.appendChild(btn);
    box.appendChild(row);
  });
}

function renderTotals() {
  const count = (list, plan) => list.filter((x) => x.plan === plan).length;
  const byPlan = (list) => PLANS.slice(1).map(([id, label]) => count(list, id) + ' ' + label).filter((t) => !/^0 /.test(t)).join(', ');
  $('op-totals').textContent = data.accounts.length + ' accounts (' + byPlan(data.accounts) + ') and ' + data.leagues.length + ' leagues (' + byPlan(data.leagues) + ').';
  const q = $('op-search').value.trim();
  $('op-search-note').textContent = q && !$('op-accounts').children.length && !$('op-leagues').children.length ? 'Nothing matches “' + q + '”.' : '';
}

function render() {
  if (!data) return;
  renderAccounts();
  renderLeagues();
  renderDeleted();
  renderTotals();
}

async function start() {
  $('op-search').addEventListener('input', render);
  if (!getSignIn()) { $('op-locked').style.display = 'block'; return; }
  try {
    data = await apiPost('opOverview', { league: '' });
    $('op-main').style.display = 'block';
    render();
  } catch (err) {
    $('op-locked').style.display = 'block';
    showStatus(err.message, 'error');
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
