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
      + (l.readOnly ? ' <span class="plan-badge plan-closed">Read-only</span>' : l.viewOnly ? ' <span class="plan-badge plan-closed">View only</span>' : '')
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
  renderOffers(a);
  renderPicks(a);
}

// ---------- Phase 24: a league offered to you ----------

const rank = (plan) => PLAN_ORDER.indexOf(plan);

// What moving to another owner's plan means, in a sentence or two.
function planChangeText(from, to, comped) {
  if (comped) return 'The league stays on ' + to.label + ', whoever owns it.';
  if (rank(to.plan) < rank(from.plan)) return 'The league moves from ' + from.label + ' to ' + to.label + ', so what ' + from.label + ' adds is paused until its owner upgrades. Nothing is deleted.';
  if (rank(to.plan) > rank(from.plan)) return 'The league moves up from ' + from.label + ' to ' + to.label + '.';
  return 'The league stays on ' + to.label + '.';
}

function renderOffers(a) {
  const box = $('offer-cards');
  box.innerHTML = '';
  (a.offers || []).forEach((o) => {
    const card = document.createElement('div');
    card.className = 'signin-card offer-card';
    card.innerHTML = '<div class="modal-kicker">A league for you</div><h2>' + esc(o.from) + ' wants to hand you ' + esc(o.name) + '</h2>'
      + '<p>You’d be its owner, and ' + esc(o.from) + ' stays on as an admin. ' + esc(planChangeText({ plan: o.planNow, label: o.planNowLabel }, { plan: o.plan, label: o.planLabel }, o.comped)) + '</p>'
      + (o.overCap ? '<p class="field-help">It has ' + o.players + ' players and ' + esc(o.planLabel) + ' takes ' + o.maxPlayers + '. Everyone stays, but nobody new can be added.</p>' : '')
      + (o.hasRoom ? '' : '<p class="field-help">Your plan has no free spot to run another league. Upgrade, or hand one of yours over first.</p>')
      + '<p class="field-help">You can answer until ' + esc(dateText(o.expiresAt)) + '.</p>';
    const row = document.createElement('div');
    row.className = 'button-row';
    const answer = (accept) => async () => {
      row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        const res = await apiPost('answerOffer', { league: o.slug, accept });
        if (accept) {
          invalidateAllCache();
          setCurrentLeague(o.slug);
          window.location.reload();
          return;
        }
        renderAccount(res.account, signedInMe());
        showStatus('You turned it down. ' + o.name + ' stays with ' + o.from + '.', 'success');
      } catch (err) {
        showError(err);
        row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    };
    [['Accept the league', 'btn', true], ['No thanks', 'btn secondary', false]].forEach(([text, cls, accept]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.textContent = text;
      if (accept && !o.hasRoom) btn.disabled = true;
      else btn.addEventListener('click', answer(accept));
      row.appendChild(btn);
    });
    card.appendChild(row);
    box.appendChild(card);
  });
}

// ---------- Phase 24: more leagues than your plan covers ----------

function pickWords(kind, p) {
  const n = p.limit === 1 ? '1 league' : p.limit + ' leagues';
  const always = p.always.length ? ' ' + p.always.join(' and ') + (p.always.length === 1 ? ' always stays open and uses one of those spots.' : ' always stay open and use those spots.') : '';
  if (kind === 'run') {
    const after = 'The others turn read-only: the leaderboard, history and Wrapped stay, but no new games. Nothing is deleted, and they open again when you upgrade.';
    return {
      title: p.slots === 1 ? 'Pick the league that stays open' : 'Pick the ' + p.slots + ' leagues that stay open',
      text: (p.from ? 'Your Pro trial ends ' + dateText(p.from) + '. After that your ' + p.planLabel + ' plan runs ' + n + '.' : 'Your ' + p.planLabel + ' plan runs ' + n + '.') + always + ' ' + after,
    };
  }
  return {
    title: p.slots === 1 ? 'Pick the league you play in' : 'Pick the ' + p.slots + ' leagues you play in',
    text: (p.from ? 'Your Pro trial ends ' + dateText(p.from) + '. After that your ' + p.planLabel + ' plan plays in ' + n + '.' : 'Your ' + p.planLabel + ' plan plays in ' + n + '.') + always
      + ' You can still see everything in the others, but not log games there.',
  };
}

function renderPicks(a) {
  const box = $('pick-cards');
  box.innerHTML = '';
  ['run', 'play'].forEach((kind) => {
    const p = (a.picks || {})[kind];
    if (!p || !p.slots) return;
    const words = pickWords(kind, p);
    const card = document.createElement('div');
    card.className = 'signin-card pick-card';
    card.id = 'pick-' + kind;
    card.innerHTML = '<div class="modal-kicker">' + esc(p.planLabel) + ' plan</div><h2>' + esc(words.title) + '</h2><p class="field-help">' + esc(words.text) + '</p>'
      + '<div class="pick-list">' + p.leagues.map((l) => '<label class="check-row"><input type="' + (p.slots === 1 ? 'radio' : 'checkbox') + '" name="pick-' + kind + '" value="' + esc(l.slug) + '"' + (l.open ? ' checked' : '') + (p.nextPickAt ? ' disabled' : '') + ' /> ' + esc(l.name) + '</label>').join('') + '</div>';
    if (p.nextPickAt) {
      card.insertAdjacentHTML('beforeend', '<p class="field-help">You can switch again on ' + esc(dateText(p.nextPickAt)) + '.</p>');
    } else {
      if (!p.from) card.insertAdjacentHTML('beforeend', '<p class="field-help">You can switch once every 30 days.</p>');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = 'Save';
      btn.addEventListener('click', async () => {
        const leagues = Array.from(card.querySelectorAll('input:checked')).map((i) => i.value);
        btn.disabled = true;
        try {
          const res = await apiPost('keepLeagues', { league: '', kind, leagues });
          invalidateAllCache();
          renderAccount(res.account, signedInMe());
          await renderThisLeague();
          showStatus(p.from ? 'Saved. You can change it until your trial ends.' : 'Saved.', 'success');
        } catch (err) {
          btn.disabled = false;
          showError(err);
        }
      });
      card.appendChild(btn);
    }
    box.appendChild(card);
  });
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
  const closed = $('this-league-closed');
  closed.style.display = info.readOnly || info.viewOnly ? 'block' : 'none';
  closed.textContent = info.readOnly || info.viewOnly ? closedLeagueText(info) : '';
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
  await renderHandover();
}

// Phase 24: the owner offers the league to a member, who has to accept.
let handover = null;

async function renderHandover() {
  const box = $('handover');
  box.style.display = 'none';
  if (!info || info.myRole !== 'owner') return;
  try { handover = await apiPost('handoverOptions', {}); } catch (err) { return; } // a backend without it yet
  box.style.display = 'block';
  const pending = handover.pending;
  const someone = handover.people.length > 0;
  $('handover-back-btn').style.display = pending ? '' : 'none';
  $('handover-form').style.display = !pending && someone ? 'block' : 'none';
  $('handover-note').textContent = pending ? 'Offered to ' + pending.to + '. They can accept until ' + dateText(pending.expiresAt) + ', on their Leagues page. You own it until then.'
    : someone ? 'Pick someone in the league. Nothing changes until they accept, and you can take the offer back.'
      : 'Nobody else is in this league with an account yet. Share the invite code first.';
  const sel = $('handover-to');
  sel.innerHTML = '<option value="">Pick someone…</option>' + handover.people.map((x) => '<option value="' + esc(x.userId) + '"' + (x.hasRoom ? '' : ' disabled') + '>' + esc(x.name) + (x.hasRoom ? '' : ' (runs all their plan allows)') + '</option>').join('');
  handoverChoice();
}

function handoverChoice() {
  const who = handover.people.find((x) => x.userId === $('handover-to').value);
  $('handover-btn').disabled = !who;
  $('handover-what').textContent = !who ? '' : who.name + ' becomes the owner and you stay on as an admin. '
    + planChangeText({ plan: handover.plan, label: PLAN_LABELS[handover.plan] }, { plan: who.plan, label: who.planLabel }, handover.comped)
    + (rank(who.plan) < rank('pro') ? ' Admin roles are on Pro and up, so yours is paused there.' : '');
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
  $('handover-to').addEventListener('change', handoverChoice);
  $('handover-btn').addEventListener('click', async () => {
    const who = handover.people.find((x) => x.userId === $('handover-to').value);
    if (!who || !window.confirm('Offer ' + info.name + ' to ' + who.name + '? They have ' + handover.offerDays + ' days to accept.')) return;
    try {
      await apiPost('offerLeague', { userId: who.userId });
      await renderHandover();
      showStatus('Offered to ' + who.name + '. Tell them to open their Leagues page.', 'success');
    } catch (err) { showError(err); }
  });
  $('handover-back-btn').addEventListener('click', async () => {
    try { await apiPost('takeBackOffer', {}); await renderHandover(); showStatus('Taken back. The league stays yours.', 'success'); } catch (err) { showError(err); renderHandover(); }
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
