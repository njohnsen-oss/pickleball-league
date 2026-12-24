// leagues.html (Phase 19): your plan, your leagues (switch between them),
// the league on screen (plan, features, invite code, settings, members and
// roles), start a league, join one with its code, and the plan table.
// Phase 25: the invite's QR code and its on/off and TV switches, time zone
// and web address, activity, archiving, deleting and bringing back a league,
// a trial in its last days, and people arriving with an invite signed out.
// The invite link and QR code themselves are in js/invite.js.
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

function dayText(iso, timeZone) {
  return iso ? new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', ...(timeZone ? { timeZone } : {}) }) : '';
}

// Something to say after the page loads again.
const FLASH_KEY = 'pickleballLeaguesFlash';
function reloadWith(text) {
  try { if (text) sessionStorage.setItem(FLASH_KEY, text); } catch (err) { /* private browsing */ }
  // Coming back with the invite still in the address would ask to join again.
  const url = new URL(window.location.href);
  url.searchParams.delete('join');
  window.history.replaceState({}, '', url.toString());
  window.location.reload();
}

function showFlash() {
  let text = '';
  try { text = sessionStorage.getItem(FLASH_KEY) || ''; sessionStorage.removeItem(FLASH_KEY); } catch (err) { text = ''; }
  if (text) showStatus(text, 'success');
}

// ---------- Time zones ----------

const COMMON_ZONES = [
  ['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'],
];

function zoneName(zone) {
  const common = COMMON_ZONES.find(([z]) => z === zone);
  return common ? common[1] + ' (' + zone.split('/').pop().replace(/_/g, ' ') + ')' : zone.replace(/_/g, ' ').replace(/\//g, ' / ');
}

function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago'; } catch (err) { return 'America/Chicago'; }
}

// The seven US zones, the one in use, and "More time zones", which swaps in
// the full list (some 400 of them) and opens it.
const MORE_ZONES = 'more';
function fillZones(sel, chosen, everywhere) {
  let all = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch (err) { all = []; } // older phones keep the short list
  const option = (z) => '<option value="' + esc(z) + '">' + esc(zoneName(z)) + '</option>';
  const common = COMMON_ZONES.map(([z]) => z);
  const mine = common.indexOf(chosen) === -1 ? [chosen] : [];
  sel.innerHTML = mine.concat(common).map(option).join('')
    + (everywhere ? all.filter((z) => common.indexOf(z) === -1 && z !== chosen).map(option).join('')
      : all.length ? '<option value="' + MORE_ZONES + '">More time zones…</option>' : '');
  sel.value = chosen;
  sel.dataset.chosen = chosen;
}

// Wraps a time zone list's change: "More time zones" isn't a pick.
function onZonePicked(sel, picked) {
  sel.addEventListener('change', () => {
    if (sel.value !== MORE_ZONES) { sel.dataset.chosen = sel.value; if (picked) picked(); return; }
    fillZones(sel, sel.dataset.chosen, true);
    try { sel.showPicker(); } catch (err) { sel.focus(); } // not every browser can open it
  });
}

// The link that opens a league's leaderboard.
function leagueLink(slug) {
  const url = new URL('index.html', window.location.href);
  url.search = '';
  url.hash = '';
  if (slug) url.searchParams.set('league', slug); // FreightWise too (Phase 28), for a phone that looked at another league last
  if (APPS_SCRIPT_URL && APPS_SCRIPT_URL !== DEFAULT_API_URL) url.searchParams.set('api', APPS_SCRIPT_URL);
  return url.toString();
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    showStatus(done, 'success');
  } catch (err) {
    showStatus(text, 'success');
  }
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
      + (l.archived ? ' <span class="plan-badge plan-closed">Archived</span>' : l.readOnly ? ' <span class="plan-badge plan-closed">Read-only</span>' : l.viewOnly ? ' <span class="plan-badge plan-closed">View only</span>' : '')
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
  renderTrial(a);
  renderDeleted(a);
  renderOffers(a);
  renderPicks(a);
}

// ---------- Phase 25: a trial in its last days, and deleted leagues ----------

const PAUSED_AFTER_TRIAL = { free: 'Live scoring, Wrapped, brackets, and scorer and admin roles pause', lite: 'Brackets, and scorer and admin roles, pause' };

function renderTrial(a) {
  const box = $('trial-card');
  box.innerHTML = '';
  const t = a.trialEnding;
  if (!t) return;
  const paused = PAUSED_AFTER_TRIAL[t.plan];
  box.innerHTML = '<div class="signin-card notice-card" id="trial-ending"><div class="modal-kicker">Your Pro trial</div><h2>It ends ' + esc(dayText(t.endsAt)) + '</h2>'
    + '<p>After that, the leagues you run are on ' + esc(t.planLabel) + '. ' + (paused ? paused + ' until you upgrade. ' : '') + 'Your games, players and history all stay, and nothing is deleted.</p>'
    + '<a class="btn secondary" href="#plans">See what each plan includes</a></div>';
}

function renderDeleted(a) {
  const list = $('deleted-list');
  const gone = a.deleted || [];
  $('deleted-leagues').style.display = gone.length ? 'block' : 'none';
  list.innerHTML = '';
  gone.forEach((l) => {
    const row = document.createElement('div');
    row.className = 'league-row';
    row.innerHTML = '<div><strong>' + esc(l.name) + '</strong><div class="field-help">You can bring it back until ' + esc(dateText(l.goneAt)) + '</div></div>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small';
    btn.textContent = 'Bring it back';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await apiPost('restoreLeague', { slug: l.slug, league: '' });
        setCurrentLeague(l.slug);
        reloadWith(res.archived
          ? l.name + ' is back, with everything in it. It’s archived, because your plan has no free spot for it right now.'
          : l.name + ' is back, with everything in it.');
      } catch (err) {
        btn.disabled = false;
        showError(err);
      }
    });
    row.appendChild(btn);
    list.appendChild(row);
  });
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

// Phase 27: when recaps come out, and the way to the newest one.
async function renderRecaps() {
  const box = $('recaps-card');
  box.textContent = info.features.recaps && !info.readOnly
    ? 'A recap of each week comes out on Monday at 9 AM, and one of each month on the 1st, when the league played 3 games or more.'
    : '';
  const list = await apiGet('getRecaps').catch(() => null);
  const newest = list && list.recaps && list.recaps[0];
  $('recaps-link').style.display = newest ? '' : 'none';
  if (newest) $('recaps-link').href = 'wrapped.html?' + newest.kind + '=' + newest.key;
}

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
  renderRecaps();

  const manage = info.myRole === 'owner' || info.myStaffRole === 'admin';
  $('manage-league').style.display = manage ? 'block' : 'none';
  $('leave-league-btn').style.display = info.myRole && info.myRole !== 'owner' ? '' : 'none';
  if (!manage) return;
  renderInvite();
  fillZones($('league-time-zone'), info.timeZone || 'America/Chicago');
  $('league-address').textContent = leagueLink(info.slug).replace(/^https?:\/\//, '').replace('/index.html', '/').replace(/[?&]api=[^&]*/, '')
    .replace('?league=' + DEFAULT_LEAGUE_SLUG, ''); // FreightWise shows as the plain address, as before
  renderClose();
  if ($('activity').open) renderActivity(true);
  $('league-public').checked = Boolean(info.isPublic);
  $('league-public').disabled = info.myRole !== 'owner';
  $('public-row').style.display = info.isDefault ? 'none' : '';
  $('rating-system').value = info.savedRatingSystem || 'elo';
  $('rating-system').disabled = !info.features.ratingChoice;
  $('rating-system-note').textContent = info.features.ratingChoice ? '' : 'Free leagues show the league rating. Lite and up can pick Pickle Rating or both.';
  await renderMembers();
  await renderHandover();
}

// Phase 25: the code, its QR code, and the two switches. A backend without
// the switches yet (inviteOn missing) shows just the code, as before.
function renderInvite() {
  const code = info.inviteCode || '';
  const works = info.inviteOn !== false;
  const newer = info.inviteOn !== undefined;
  $('invite-code').textContent = code;
  $('invite-code').classList.toggle('is-off', !works);
  $('invite-help').textContent = !code ? 'This league has no invite code yet. Make one, and anyone with it can join after signing in.'
    : works ? 'Anyone with this code can join after signing in.'
      : 'The invite is turned off, so nobody can join with this code, its link or its QR code.';
  const qr = code && works ? inviteQrSvg(code, 'QR code to join ' + info.name) : '';
  $('invite-qr').innerHTML = qr;
  $('invite-qr').style.display = qr ? '' : 'none';
  $('save-invite-btn').style.display = qr ? '' : 'none';
  $('save-invite-btn').textContent = canShareFiles() ? 'Share the QR code' : 'Save the QR code';
  $('copy-invite-btn').style.display = code && works ? '' : 'none';
  $('new-invite-btn').textContent = code ? 'Make a new code' : 'Make a code';
  $('invite-on').closest('label').style.display = newer && code ? '' : 'none';
  $('invite-on').checked = works;
  $('tv-invite').closest('label').style.display = newer ? '' : 'none';
  $('tv-invite').checked = Boolean(info.tvInvite);
  $('tv-invite').disabled = !works || info.readOnly;
  $('tv-invite-note').textContent = !newer ? ''
    : info.readOnly ? 'Not while the league is read-only, since nobody can join it.'
      : !works ? 'Turn the invite on first.'
        : info.tvInvite ? 'It’s on the TV screen now, next to the “Follow on your phone” code. It leaves the TV within a minute when you turn this off.'
          : 'It goes next to the “Follow on your phone” code, between games and during them.';
}

function canShareFiles() {
  try { return Boolean(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] })); } catch (err) { return false; }
}

async function saveInvitePicture() {
  const blob = await invitePicture(info.inviteCode, info.name);
  if (!blob) { showStatus('Couldn’t make the picture. Copy the link instead.', 'error'); return; }
  const name = 'join-' + info.slug + '.png';
  if (canShareFiles()) {
    try {
      await navigator.share({ files: [new File([blob], name, { type: 'image/png' })], title: 'Join ' + info.name });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return; // closed the share sheet
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  showStatus('Saved the picture. Print it, post it or send it.', 'success');
}

// Phase 25: archive, open again, delete. Only an owner sees it, and never
// for FreightWise (the backend says so in canClose, and refuses it too).
function renderClose() {
  const box = $('close-league');
  box.style.display = info.canClose ? '' : 'none';
  if (!info.canClose) return;
  $('archive-help').textContent = info.archived
    ? 'This league is archived: read-only for everyone, and not using a spot on your plan. Open it again to play in it.'
    : 'Archiving makes it read-only for everyone: the leaderboard, history and Wrapped stay, and it doesn’t use a spot on your plan. Nothing is deleted, and you can open it again.';
  $('archive-btn').textContent = info.archived ? 'Open this league again' : 'Archive this league';
  $('delete-name-is').textContent = info.name;
  $('delete-name').value = '';
  $('delete-league-btn').disabled = true;
}

const sameName = (a, b) => String(a).trim().replace(/\s+/g, ' ').toLowerCase() === String(b).trim().replace(/\s+/g, ' ').toLowerCase();

// ---------- Phase 25: who changed what ----------

let activityLast = null;

async function renderActivity(fresh) {
  if (fresh) activityLast = null;
  const list = $('activity-list');
  let res;
  try { res = await apiPost('getActivity', activityLast ? { before: activityLast } : {}); } catch (err) { $('activity-note').textContent = err.message; return; }
  if (fresh) list.innerHTML = '';
  const zone = info.timeZone;
  res.lines.forEach((l) => {
    const when = new Date(l.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) });
    const li = document.createElement('li');
    li.innerHTML = '<strong>' + esc(l.text) + '</strong><span class="field-help">' + esc(l.actor) + ' · ' + esc(when) + '</span>';
    list.appendChild(li);
    activityLast = l.id;
  });
  $('activity-more-btn').style.display = res.more ? '' : 'none';
  $('activity-note').textContent = list.children.length ? (res.more ? '' : 'That’s everything from the last year.') : 'Nothing yet. Games, players, polls, roles and settings show up here as they change.';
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
          m.role = sel.value; // what to go back to if the next change doesn't save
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
  $('copy-invite-btn').addEventListener('click', () => copyText(inviteLink(info.inviteCode), 'Invite link copied.'));
  $('save-invite-btn').addEventListener('click', saveInvitePicture);
  $('copy-address-btn').addEventListener('click', () => copyText(leagueLink(info.slug), info.isPublic ? 'Link copied. Anyone with it can see the leaderboard.' : 'Link copied. It opens for people in the league.'));
  const change = (patch, done) => async () => {
    try {
      await apiPost('setLeagueSettings', patch());
      await renderThisLeague();
      showStatus(done(), 'success');
    } catch (err) {
      showError(err);
      renderThisLeague();
    }
  };
  const setting = (id, patch, done) => $(id).addEventListener('change', change(patch, done));
  setting('invite-on', () => ({ inviteOn: $('invite-on').checked }), () => (info.inviteOn ? 'The invite works again, with the same code.' : 'The invite is off. Nobody new can join with it.'));
  setting('tv-invite', () => ({ tvInvite: $('tv-invite').checked }), () => (info.tvInvite ? 'The TV screen shows the invite within a minute.' : 'The TV screen drops the invite within a minute.'));
  onZonePicked($('league-time-zone'), change(() => ({ timeZone: $('league-time-zone').value }), () => 'Saved. The league goes by ' + zoneName(info.timeZone) + ' time.'));
  $('activity').addEventListener('toggle', () => { if ($('activity').open) renderActivity(true); });
  $('activity-more-btn').addEventListener('click', () => renderActivity(false));
  $('archive-btn').addEventListener('click', async () => {
    const opening = info.archived;
    if (!opening && !window.confirm('Archive ' + info.name + '? It turns read-only for everyone until you open it again.')) return;
    $('archive-btn').disabled = true;
    try {
      await apiPost(opening ? 'openLeague' : 'archiveLeague', {});
      invalidateAllCache();
      reloadWith(opening ? info.name + ' is open again.' : info.name + ' is archived. Open it again here any time.');
    } catch (err) {
      $('archive-btn').disabled = false;
      showError(err);
    }
  });
  $('delete-name').addEventListener('input', () => { $('delete-league-btn').disabled = !sameName($('delete-name').value, info.name); });
  $('delete-league-btn').addEventListener('click', async () => {
    if (!window.confirm('Delete ' + info.name + ' for everyone? You can bring it back for 30 days.')) return;
    $('delete-league-btn').disabled = true;
    try {
      const res = await apiPost('deleteLeague', { confirmName: $('delete-name').value });
      setCurrentLeague('');
      reloadWith(info.name + ' is deleted. You can bring it back for ' + res.days + ' days, under Your leagues.');
    } catch (err) {
      $('delete-league-btn').disabled = false;
      showError(err);
    }
  });
  $('new-invite-btn').addEventListener('click', async () => {
    if (info.inviteCode && !window.confirm('Make a new code? The old code, link and QR code stop working.')) return;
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
      const res = await apiPost('offerLeague', { userId: who.userId });
      await renderHandover();
      showStatus('Offered to ' + who.name + '. ' + (res.told ? 'They got a notification, and' : 'Tell them:') + ' it’s waiting on their Leagues page.', 'success');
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

// Phase 25: the web address fills itself in from the name until the owner
// types one, and says at once whether it's free.
let addressTyped = false;
let addressAsk = 0;
let addressTimer = null;

function addressNote(html) { $('new-league-slug-note').innerHTML = html; }

async function checkAddressNow() {
  const typed = $('new-league-slug').value.trim();
  const name = $('new-league-name').value.trim();
  const ask = ++addressAsk;
  if (addressTyped ? !typed : !name) { addressNote('Letters, numbers and dashes. It can’t be changed later.'); return; }
  try {
    const res = await apiPost('checkAddress', addressTyped ? { slug: typed, league: '' } : { name, league: '' });
    if (ask !== addressAsk) return; // they kept typing
    if (!addressTyped) $('new-league-slug').value = res.slug;
    if (res.ok) {
      addressNote('Free. The league’s link will end in <strong>?league=' + esc(res.slug) + '</strong>, and it can’t be changed later.');
    } else {
      addressNote('<strong>' + esc(res.slug) + '</strong> is taken. <button type="button" class="link-btn" id="use-suggestion">Use ' + esc(res.suggestion) + '</button>');
      $('use-suggestion').addEventListener('click', () => { $('new-league-slug').value = res.suggestion; checkAddressNow(); });
    }
  } catch (err) {
    if (ask === addressAsk) addressNote(esc(err.message));
  }
}

function askAboutAddress() {
  clearTimeout(addressTimer);
  addressTimer = setTimeout(checkAddressNow, 450);
}

function wireStartJoin() {
  fillZones($('new-league-zone'), deviceZone());
  onZonePicked($('new-league-zone'));
  $('new-league-name').addEventListener('input', () => { if (!addressTyped) askAboutAddress(); });
  $('new-league-slug').addEventListener('input', () => { addressTyped = Boolean($('new-league-slug').value.trim()); askAboutAddress(); });
  $('create-league-btn').addEventListener('click', async () => {
    const btn = $('create-league-btn');
    btn.disabled = true;
    try {
      const res = await apiPost('createLeague', { name: $('new-league-name').value, slug: $('new-league-slug').value.trim(), timeZone: $('new-league-zone').value, playerName: $('new-league-player').value, isPublic: $('new-league-public').checked, league: '' });
      setCurrentLeague(res.league.slug);
      reloadWith(res.league.name + ' is ready. Invite people with the code or QR code below.');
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
      reloadWith(res.already ? 'You’re already in ' + res.league.name + '.' : 'You’re in ' + res.league.name + '.');
    } catch (err) {
      showError(err);
      btn.disabled = false;
    }
  });
}

async function findLeague() {
  try {
    const res = await apiPost('previewInvite', { code: $('join-code').value, league: '' });
    if (account && account.leagues.some((l) => l.slug === res.slug)) {
      $('join-step').style.display = 'none';
      showStatus('You’re already in ' + res.name + '. Switch to it under Your leagues.', 'success');
      return;
    }
    $('join-step').style.display = 'block';
    $('join-league-name').textContent = 'Joining ' + res.name + '.';
    const sel = $('join-claim');
    sel.innerHTML = '<option value="">I’m new here (add me)</option>' + res.unclaimed.map((p) => '<option value="' + esc(p.PlayerId) + '">' + esc(p.Name) + '</option>').join('');
    sel.dispatchEvent(new Event('change'));
  } catch (err) {
    showError(err);
  }
}

// Phase 25: opened an invite without being signed in. Say which league it's
// for, and keep the code for right after they sign in.
async function showInvited(code) {
  try {
    const res = await apiPost('previewInvite', { code, league: '' });
    savePendingJoin(code);
    $('invited-name').textContent = 'Join ' + res.name;
    $('invited').style.display = 'block';
    $('signed-out').style.display = 'none';
  } catch (err) {
    savePendingJoin('');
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
  const invite = cleanInviteCode(params.get('join'));
  if (invite) $('join-code').value = invite;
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
    savePendingJoin('');
    if (invite) await findLeague();
  } else if (invite) {
    await showInvited(invite);
  }
  try { await renderThisLeague(); } catch (err) { showError(err); }
  showFlash();
  if (window.location.hash === '#plans') $('plans').scrollIntoView();
  else if (invite && signedIn && $('join-step').style.display !== 'none') $('join-code').closest('.signin-card').scrollIntoView();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
