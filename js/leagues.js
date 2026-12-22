// leagues.html (Phase 19): your plan, your leagues (switch between them),
// the league on screen (plan, features, invite code, settings, members and
// roles), start a league, join one with its code, and the plan table.
// Also signs in as a made-up test account where the backend allows it
// (the practice copy, or the TEST project with test sign-in on).

const $ = (id) => document.getElementById(id);
const PLAN_ORDER = ['free', 'lite', 'pro', 'club'];
const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', scorer: 'Scorer', player: 'Player' };

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showStatus(text, kind) {
  const el = $('leagues-status');
  el.style.display = text ? 'block' : 'none';
  el.className = 'status' + (kind ? ' ' + kind : '');
  el.textContent = text || '';
  if (text) el.scrollIntoView({ block: 'nearest' });
}

function showError(err) {
  const card = typeof upgradeCardForError === 'function' ? upgradeCardForError(err) : null;
  showStatus(err.message, 'error');
  if (card) $('leagues-status').insertAdjacentHTML('beforeend', card);
}

function limitText(n) {
  return n === null || n === undefined ? 'unlimited' : String(n);
}

function dateText(iso) {
  return iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
}

// ---------- Plans table ----------

const PLAN_ROWS = [
  ['Players per league', (p) => limitText(p.maxPlayers)],
  ['Leagues you can run', (p) => limitText(p.maxOwned)],
  ['Leagues you can be in', (p) => limitText(p.maxJoined)],
  ['Game logging and leaderboard', () => 'Yes'],
  ['Live scoring', (p) => (p.liveScoring ? 'Yes' : 'No')],
  ['Rating', (p) => (p.ratingChoice ? 'Pickle Rating, or pick' : 'League rating')],
  ['Wrapped', (p) => (p.wrapped ? 'Yearly' : 'No')],
  ['Weekly and monthly recaps', (p) => (p.recaps ? 'Yes' : 'No')],
  ['Scorer and admin roles', (p) => (p.roles ? 'Yes' : 'Owner only')],
  ['Tournament brackets', (p) => (p.bracketsPerMonth === 0 ? 'No' : p.bracketsPerMonth === null ? 'Unlimited' : p.bracketsPerMonth + ' a month')],
];

async function renderPlans() {
  let plans = null;
  try { plans = (await apiPost('getPlans', {})).plans; } catch (err) { plans = null; }
  if (!plans) { $('plans').style.display = 'none'; return; }
  const head = '<tr><th></th>' + plans.map((p) => '<th>' + esc(p.label) + '</th>').join('') + '</tr>';
  const rows = PLAN_ROWS.map(([label, fn]) => '<tr><th scope="row">' + esc(label) + '</th>' + plans.map((p) => '<td>' + esc(fn(p)) + '</td>').join('') + '</tr>').join('');
  $('plan-table').innerHTML = '<thead>' + head + '</thead><tbody>' + rows + '</tbody>';
}

// ---------- Test accounts ----------

async function renderTestAccounts(force) {
  let res = null;
  try { res = await apiPost('testAccounts', {}); } catch (err) { res = null; }
  const box = $('test-accounts');
  if (!res || !res.available) { box.style.display = 'none'; return false; }
  const signedIn = Boolean(getSignIn());
  box.style.display = !signedIn || force ? 'block' : 'none';
  $('switch-test-btn').style.display = signedIn ? '' : 'none';
  $('test-accounts-help').textContent = IS_DEMO
    ? 'Made-up accounts in this practice copy, one for each kind of user. No email or password needed.'
    : 'Made-up accounts on the TEST project, one for each kind of user. No email or password needed.';
  const list = $('test-account-list');
  list.innerHTML = '';
  res.accounts.forEach((a) => {
    const row = document.createElement('div');
    row.className = 'test-account';
    const where = a.leagues.length ? a.leagues.map((l) => ROLE_NAMES[l.role] + ' in ' + l.name).join(', ') : 'Not in a league yet';
    row.innerHTML = '<div><strong>' + esc(a.label) + '</strong> <span class="plan-badge plan-' + esc(a.plan) + '">' + esc(a.plan) + '</span>'
      + (a.isOperator ? ' <span class="plan-badge">operator</span>' : '') + '<div class="field-help">' + esc(where) + '</div></div>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small';
    btn.textContent = 'Sign in';
    btn.addEventListener('click', () => signInAsTest(a, btn));
    row.appendChild(btn);
    list.appendChild(row);
  });
  return true;
}

async function signInAsTest(account, btn) {
  btn.disabled = true;
  try {
    const res = await apiPost('testSignIn', { userId: account.userId });
    saveSignIn(res.session, null);
    try { await refreshMe(); } catch (err) { /* the page still works without it */ }
    // Land in the account's first league, so the role shows straight away.
    const acct = await apiPost('myAccount', { league: '' });
    const lead = acct.leagues[0];
    setCurrentLeague(lead ? lead.slug : '');
    window.location.reload();
  } catch (err) {
    showError(err);
    btn.disabled = false;
  }
}

// ---------- You ----------

let account = null;

function renderAccount(a, me) {
  account = a;
  const name = (me && (me.displayName || (me.player && me.player.Name))) || (getSignIn() && getSignIn().me && getSignIn().me.email) || 'Your account';
  $('you-name').textContent = name;
  $('you-plan').textContent = a.planLabel;
  $('you-plan').className = 'plan-badge plan-' + a.plan;
  $('you-plan-note').textContent = a.source === 'trial' ? 'Pro trial until ' + dateText(a.trialEndsAt)
    : a.source === 'comp' ? 'Given by the operator' + (a.compUntil ? ' until ' + dateText(a.compUntil) : '')
      : a.trialUsed ? 'Your Pro trial is over' : 'Start a league to get 14 days of Pro';
  $('you-usage').innerHTML = '<li>Running ' + a.owned + ' of ' + esc(limitText(a.maxOwned)) + ' leagues</li>'
    + '<li>In ' + a.joined + ' of ' + esc(limitText(a.maxJoined)) + ' leagues</li>';
  $('operator-link').style.display = a.isOperator ? '' : 'none';
  $('start-help').textContent = a.trialUsed ? 'Your plan sets how many leagues you can run.' : 'Your first league comes with 14 days of Pro, no card needed.';

  const current = currentLeagueSlug() || DEFAULT_LEAGUE_SLUG;
  const list = $('my-leagues');
  list.innerHTML = '';
  const shown = a.leagues.slice();
  if (!shown.some((l) => l.slug === DEFAULT_LEAGUE_SLUG)) shown.push({ slug: DEFAULT_LEAGUE_SLUG, name: 'FreightWise (public)', role: null, planLabel: 'Club', plan: 'club', visitor: true });
  shown.forEach((l) => {
    const row = document.createElement('div');
    row.className = 'league-row' + (l.slug === current ? ' current' : '');
    row.innerHTML = '<div><strong>' + esc(l.name) + '</strong> <span class="plan-badge plan-' + esc(l.plan) + '">' + esc(l.planLabel) + '</span>'
      + '<div class="field-help">' + (l.visitor ? 'Visitor' : esc(ROLE_NAMES[l.role])) + (l.slug === current ? ' · showing now' : '') + '</div></div>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small' + (l.slug === current ? ' secondary' : '');
    btn.textContent = l.slug === current ? 'Open' : 'Switch';
    btn.addEventListener('click', () => {
      setCurrentLeague(l.slug);
      window.location.href = 'index.html';
    });
    row.appendChild(btn);
    list.appendChild(row);
  });
  $('my-leagues-empty').style.display = a.leagues.length ? 'none' : 'block';
}

// ---------- This league ----------

const FEATURE_ROWS = [
  ['liveScoring', 'Live scoring'],
  ['ratingChoice', 'Pick the rating display'],
  ['wrapped', 'Wrapped (year in review)'],
  ['recaps', 'Weekly and monthly recaps'],
  ['roles', 'Scorer and admin roles'],
  ['brackets', 'Tournament brackets'],
];
const NEEDS = { liveScoring: 'Lite', ratingChoice: 'Lite', wrapped: 'Lite', recaps: 'Pro', roles: 'Pro', brackets: 'Pro' };

let info = null;

async function renderThisLeague() {
  info = await loadLeagueInfo(true);
  const box = $('this-league');
  if (!info || info.locked || !info.features) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  $('this-league-name').textContent = info.name || 'This league';
  $('this-league-plan').textContent = info.planLabel;
  $('this-league-plan').className = 'plan-badge plan-' + info.plan;
  $('this-league-plan-note').textContent = (info.comped ? 'Comped by the operator. ' : 'From the owner’s plan. ')
    + ({ owner: 'You’re the owner here.', admin: 'You’re an admin here.', scorer: 'You’re a scorer here.', player: 'You’re a player here.' }[info.myRole] || 'You’re visiting.')
    + (info.rolePaused ? ' Your role is paused on this plan.' : '');
  $('this-league-features').innerHTML = FEATURE_ROWS.map(([k, label]) => {
    const on = info.features[k];
    let extra = '';
    if (k === 'brackets' && on && info.features.bracketsPerMonth) extra = ' (' + info.features.bracketsPerMonth + ' a month)';
    return '<li class="' + (on ? 'on' : 'off') + '">' + (on ? '✓ ' : '✕ ') + esc(label) + extra + (on ? '' : ' <span class="field-help">' + NEEDS[k] + ' and up</span>') + '</li>';
  }).join('');
  const u = info.usage || {};
  let usage = '<li>' + u.players + ' of ' + esc(limitText(u.maxPlayers)) + ' players</li>';
  if (u.bracketsPerMonth) usage += '<li>' + (u.bracketsThisMonth || 0) + ' of ' + u.bracketsPerMonth + ' brackets used this month (the owner’s, across their leagues)</li>';
  $('this-league-usage').innerHTML = usage;
  $('recaps-card').textContent = info.features.recaps
    ? 'Weekly and monthly recaps are part of this plan. They’re built in a later phase, so nothing is sent yet.'
    : '';

  const manage = info.myRole === 'owner' || info.myStaffRole === 'admin';
  $('manage-league').style.display = manage ? 'block' : 'none';
  $('leave-league-btn').style.display = info.myRole && info.myRole !== 'owner' ? '' : 'none';
  if (!manage) return;
  $('invite-code').textContent = info.inviteCode || '';
  $('league-public').checked = Boolean(info.isPublic);
  $('league-public').disabled = info.myRole !== 'owner';
  $('public-row').style.display = info.isDefault ? 'none' : '';
  $('rating-system').value = info.savedRatingSystem || 'elo';
  $('rating-system').disabled = !info.features.ratingChoice;
  $('rating-system-note').textContent = info.features.ratingChoice ? '' : 'Free leagues show the league rating. Lite and up can pick Pickle Rating or both.';
  await renderMembers();
}

async function renderMembers() {
  let res;
  try { res = await apiPost('getMembers', {}); } catch (err) { $('members-list').textContent = err.message; return; }
  $('members-note').textContent = res.rolesOn
    ? 'Admins run the league with you; scorers record games and live scores.'
    : 'Scorer and admin roles are on Pro and up. On this plan the owner does everything.';
  const list = $('members-list');
  list.innerHTML = '';
  res.members.forEach((m) => {
    const row = document.createElement('div');
    row.className = 'member-row';
    const who = m.label || m.email;
    row.innerHTML = '<div><strong>' + esc(who) + '</strong><div class="field-help">' + esc(m.playerName ? 'Plays as ' + m.playerName : 'No player linked') + '</div></div>';
    if (m.role === 'owner') {
      row.insertAdjacentHTML('beforeend', '<span class="plan-badge">Owner</span>');
    } else {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Role for ' + who);
      ['admin', 'scorer', 'player'].forEach((r) => {
        const o = document.createElement('option');
        o.value = r;
        o.textContent = ROLE_NAMES[r];
        sel.appendChild(o);
      });
      sel.value = m.role;
      sel.addEventListener('change', async () => {
        try {
          await apiPost('setMemberRole', { userId: m.userId, role: sel.value });
          showStatus(who + ' is now ' + ROLE_NAMES[sel.value].toLowerCase() + '.', 'success');
        } catch (err) {
          sel.value = m.role;
          showError(err);
        }
      });
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn small secondary';
      rm.textContent = 'Remove';
      rm.addEventListener('click', async () => {
        if (!window.confirm('Remove ' + who + ' from this league? Their games stay.')) return;
        try { await apiPost('removeMember', { userId: m.userId }); renderMembers(); } catch (err) { showError(err); }
      });
      const actions = document.createElement('div');
      actions.className = 'member-actions';
      actions.appendChild(sel);
      actions.appendChild(rm);
      row.appendChild(actions);
    }
    list.appendChild(row);
  });
}

function wireManage() {
  $('copy-invite-btn').addEventListener('click', async () => {
    const url = new URL('leagues.html', window.location.href);
    url.search = '';
    url.searchParams.set('join', info.inviteCode);
    if (APPS_SCRIPT_URL && APPS_SCRIPT_URL !== DEFAULT_API_URL) url.searchParams.set('api', APPS_SCRIPT_URL);
    try {
      await navigator.clipboard.writeText(url.toString());
      showStatus('Invite link copied.', 'success');
    } catch (err) {
      showStatus('Invite link: ' + url.toString(), 'success');
    }
  });
  $('new-invite-btn').addEventListener('click', async () => {
    if (!window.confirm('Make a new code? The old code and link stop working.')) return;
    try { await apiPost('setLeagueSettings', { newInviteCode: true }); await renderThisLeague(); } catch (err) { showError(err); }
  });
  $('league-public').addEventListener('change', async () => {
    try { await apiPost('setLeagueSettings', { isPublic: $('league-public').checked }); showStatus('Saved.', 'success'); } catch (err) { showError(err); renderThisLeague(); }
  });
  $('rating-system').addEventListener('change', async () => {
    try { await apiPost('setLeagueSettings', { ratingSystem: $('rating-system').value }); showStatus('Saved. The leaderboard shows it now.', 'success'); invalidateAllCache(); } catch (err) { showError(err); renderThisLeague(); }
  });
  $('leave-league-btn').addEventListener('click', async () => {
    if (!window.confirm('Leave this league? Your games stay on its leaderboard.')) return;
    try { await apiPost('leaveLeague', {}); setCurrentLeague(''); window.location.reload(); } catch (err) { showError(err); }
  });
}

// ---------- Start and join ----------

function wireStartJoin() {
  $('create-league-btn').addEventListener('click', async () => {
    const btn = $('create-league-btn');
    btn.disabled = true;
    try {
      const res = await apiPost('createLeague', { name: $('new-league-name').value, playerName: $('new-league-player').value, isPublic: $('new-league-public').checked, league: '' });
      setCurrentLeague(res.league.slug);
      window.location.reload();
    } catch (err) {
      showError(err);
      btn.disabled = false;
    }
  });
  $('find-league-btn').addEventListener('click', findLeague);
  $('join-claim').addEventListener('change', () => {
    const fresh = $('join-claim').value === '';
    $('join-player').style.display = fresh ? '' : 'none';
    $('join-player-label').style.display = fresh ? '' : 'none';
  });
  $('join-league-btn').addEventListener('click', async () => {
    const btn = $('join-league-btn');
    btn.disabled = true;
    try {
      const claim = $('join-claim').value;
      const res = await apiPost('joinLeague', { code: $('join-code').value, claimPlayerId: claim, playerName: claim ? '' : $('join-player').value, league: '' });
      setCurrentLeague(res.league.slug);
      window.location.reload();
    } catch (err) {
      showError(err);
      btn.disabled = false;
    }
  });
}

async function findLeague() {
  try {
    const res = await apiPost('previewInvite', { code: $('join-code').value, league: '' });
    $('join-step').style.display = 'block';
    $('join-league-name').textContent = 'Joining ' + res.name + '.';
    const sel = $('join-claim');
    sel.innerHTML = '<option value="">I’m new here (add me)</option>' + res.unclaimed.map((p) => '<option value="' + esc(p.PlayerId) + '">' + esc(p.Name) + '</option>').join('');
    sel.dispatchEvent(new Event('change'));
  } catch (err) {
    showError(err);
  }
}

// ---------- Start ----------

async function start() {
  wireManage();
  wireStartJoin();
  $('switch-test-btn').addEventListener('click', () => renderTestAccounts(true).then(() => $('test-accounts').scrollIntoView()));
  $('leagues-sign-out').addEventListener('click', () => {
    clearSignIn();
    setCurrentLeague('');
    window.location.reload();
  });
  const params = new URLSearchParams(window.location.search);
  if (params.get('join')) $('join-code').value = params.get('join');
  renderPlans();
  const signedIn = Boolean(getSignIn());
  await renderTestAccounts(false);
  $('signed-out').style.display = signedIn ? 'none' : 'block';
  $('signed-in').style.display = signedIn ? 'block' : 'none';
  $('start-join').style.display = signedIn ? 'block' : 'none';
  if (signedIn) {
    try {
      const a = await apiPost('myAccount', { league: '' });
      renderAccount(a, signedInMe());
    } catch (err) {
      // A sign-in this backend no longer knows (say, after the practice
      // copy was reset): forget it and start from the signed-out page.
      if (isSignInError(err)) {
        clearSignIn();
        setCurrentLeague('');
        window.location.reload();
        return;
      }
      showError(err);
    }
    if (params.get('join')) findLeague();
  }
  try { await renderThisLeague(); } catch (err) { showError(err); }
  if (window.location.hash === '#plans') $('plans').scrollIntoView();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
