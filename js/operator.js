// operator.html (Phase 19): the plan switcher. The operator gives any
// account or league a plan for free (a comp plan, the stand-in for a paid
// plan until Stripe), ends or resets trials, and adds, changes or removes
// anyone's role in any league. The league function checks the operator flag
// on every call; this page only draws what it returns.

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

function renderAccounts() {
  const box = $('op-accounts');
  box.innerHTML = '';
  data.accounts.forEach((a) => {
    const row = document.createElement('div');
    row.className = 'op-row';
    const trial = a.trialActive ? 'Pro trial until ' + new Date(a.trialEndsAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : a.trialEndsAt ? 'Trial used' : 'Trial not used';
    row.innerHTML = '<div><strong>' + esc(a.label || a.email) + '</strong>'
      + (a.isTest ? ' <span class="plan-badge">test</span>' : '') + (a.isOperator ? ' <span class="plan-badge">operator</span>' : '')
      + '<div class="field-help">' + esc(a.label ? a.email : '') + ' Plan now: <span class="plan-badge plan-' + esc(a.plan) + '">' + esc(a.plan) + '</span> · ' + esc(trial) + '</div></div>';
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
    box.appendChild(row);
  });
}

function renderLeagues() {
  const box = $('op-leagues');
  box.innerHTML = '';
  data.leagues.forEach((l) => {
    const card = document.createElement('div');
    card.className = 'op-league';
    card.innerHTML = '<div class="op-row"><div><strong>' + esc(l.name) + '</strong> <span class="plan-badge plan-' + esc(l.plan) + '">' + esc(l.plan) + '</span>'
      + '<div class="field-help">/' + esc(l.slug) + ' · ' + (l.isPublic ? 'public' : 'private') + (l.readOnly ? ' · read-only' : '') + ' · ' + l.players + ' players · owner ' + esc(l.ownerUserId ? nameOf(l.ownerUserId) : 'none') + '</div></div></div>';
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

function render() {
  if (!data) return;
  renderAccounts();
  renderLeagues();
}

async function start() {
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
