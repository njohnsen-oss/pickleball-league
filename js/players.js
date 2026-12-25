// Phase 17: player ids that have a signed-in account, loaded for the admin.
let linkedPlayerIds = new Set();

// A name is whatever someone typed when they joined: shown as text, never as code.
function escName(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderRow(p, archived) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><a class="player-link" href="player.html?name=${encodeURIComponent(p.Name)}">${escName(p.Name)}</a></td>
    <td>${Math.round(p.Elo)}</td>
    <td class="admin-only"><div class="player-admin-actions"></div></td>
  `;
  const linked = linkedPlayerIds.has(p.PlayerId);
  if (linked) {
    const badge = document.createElement('span');
    badge.className = 'linked-badge admin-only signin-only';
    badge.textContent = 'Account';
    badge.title = 'Signed in on their phone';
    tr.firstElementChild.appendChild(badge);
  }
  const actions = tr.querySelector('.player-admin-actions');
  if (!archived) {
    const invite = document.createElement('button');
    invite.className = 'small secondary signin-only';
    invite.textContent = linked ? 'Unlink' : 'Invite';
    invite.addEventListener('click', () => (linked ? unlinkPlayer(p, invite) : createInvite(p, invite)));
    actions.appendChild(invite);
  }
  const btn = document.createElement('button');
  btn.className = 'small';
  btn.textContent = archived ? 'Unarchive' : 'Archive';
  btn.addEventListener('click', () => setArchived(p.PlayerId, p.Name, !archived, btn));
  actions.appendChild(btn);
  return tr;
}

// Who has an account. Admin only; quietly skipped otherwise.
async function loadLinkedPlayers() {
  if (typeof isAdminUnlocked !== 'function' || !isAdminUnlocked()) return false;
  const passcode = storedCredential();
  if (!passcode) return false;
  try {
    const res = await apiPost('getAccounts', { passcode });
    linkedPlayerIds = new Set(res.linkedPlayerIds || []);
    return true;
  } catch (err) {
    return false;
  }
}

function inviteLinkFor(code) {
  const url = new URL('signin.html', window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('claim', code);
  // The league rides along too (Phase 28): the code only works in the league
  // that made it, and the player's phone opens on the founding league, or on whichever
  // league it looked at last.
  if (typeof currentLeagueSlug === 'function') url.searchParams.set('league', currentLeagueSlug() || DEFAULT_LEAGUE_SLUG);
  // The TEST link (or any other data source) rides along, so the invite
  // signs in to the same league.
  if (typeof DEFAULT_API_URL === 'string' && APPS_SCRIPT_URL !== DEFAULT_API_URL) url.searchParams.set('api', APPS_SCRIPT_URL);
  return url.toString();
}

function showInvite(name, link, expiresAt, alreadyLinked) {
  const box = document.getElementById('invite-box');
  const days = Math.max(1, Math.round((Date.parse(expiresAt) - Date.now()) / 86400000));
  box.style.display = 'block';
  box.innerHTML = '';
  const title = document.createElement('h2');
  title.textContent = 'Invite for ' + name;
  const help = document.createElement('p');
  help.className = 'field-help';
  help.textContent = 'Send this link to ' + name + '. They open it on their phone, sign in with their email, and it links to their player. It works once, for ' + days + ' days.'
    + (alreadyLinked ? ' ' + name + ' already has an account linked; this link only works for that same account.' : '');
  const input = document.createElement('input');
  input.type = 'text';
  input.readOnly = true;
  input.value = link;
  input.id = 'invite-link';
  input.setAttribute('aria-label', 'Invite link');
  input.addEventListener('focus', () => input.select());
  const row = document.createElement('div');
  row.className = 'button-row';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn';
  copy.textContent = 'Copy link';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      copy.textContent = 'Copied';
    } catch (err) {
      input.focus();
      input.select();
      copy.textContent = 'Select and copy';
    }
  });
  row.appendChild(copy);
  if (navigator.share) {
    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'btn secondary';
    share.textContent = 'Share';
    share.addEventListener('click', () => navigator.share({ title: 'Your league sign-in', text: 'Sign in to the pickleball league:', url: link }).catch(() => {}));
    row.appendChild(share);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn secondary';
  close.textContent = 'Done';
  close.addEventListener('click', () => { box.style.display = 'none'; box.innerHTML = ''; });
  row.appendChild(close);
  box.append(title, help, input, row);
  if (box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function createInvite(p, btn) {
  const statusEl = document.getElementById('status');
  btn.disabled = true;
  try {
    const passcode = await getOrPromptPasscode();
    if (!passcode) return;
    const res = await apiPost('createInvite', { passcode, playerId: p.PlayerId });
    showInvite(res.player.Name, inviteLinkFor(res.code), res.expiresAt, res.alreadyLinked);
  } catch (err) {
    if (passcodeRefused(err.message)) clearStoredPasscode();
    statusEl.className = 'status error';
    statusEl.textContent = 'Could not make an invite for ' + p.Name + ': ' + err.message;
  } finally {
    btn.disabled = false;
  }
}

async function unlinkPlayer(p, btn) {
  if (!window.confirm('Unlink ' + p.Name + '’s account? They can’t log games or check in until you send a new invite. Their games stay.')) return;
  const statusEl = document.getElementById('status');
  btn.disabled = true;
  try {
    const passcode = await getOrPromptPasscode();
    if (!passcode) return;
    await apiPost('unlinkPlayer', { passcode, playerId: p.PlayerId });
    linkedPlayerIds.delete(p.PlayerId);
    statusEl.className = 'status success';
    statusEl.textContent = p.Name + '’s account is unlinked.';
    await loadPlayersList();
  } catch (err) {
    if (passcodeRefused(err.message)) clearStoredPasscode();
    statusEl.className = 'status error';
    statusEl.textContent = 'Could not unlink ' + p.Name + ': ' + err.message;
  } finally {
    btn.disabled = false;
  }
}

async function loadPlayersList() {
  const loading = document.getElementById('loading');
  const rosterContent = document.getElementById('roster-content');

  const activeBody = document.getElementById('active-body');
  const activeTable = document.getElementById('active-table');
  const activeEmpty = document.getElementById('active-empty');
  const archivedBody = document.getElementById('archived-body');
  const archivedTable = document.getElementById('archived-table');
  const archivedEmpty = document.getElementById('archived-empty');

  const draw = (players) => {
    const active = players.filter((p) => p.Archived !== true).sort((a, b) => a.Name.localeCompare(b.Name));
    const archived = players.filter((p) => p.Archived === true).sort((a, b) => a.Name.localeCompare(b.Name));

    activeBody.innerHTML = '';
    active.forEach((p) => activeBody.appendChild(renderRow(p, false)));
    activeTable.style.display = active.length ? 'table' : 'none';
    activeEmpty.style.display = active.length ? 'none' : 'block';

    archivedBody.innerHTML = '';
    archived.forEach((p) => archivedBody.appendChild(renderRow(p, true)));
    archivedTable.style.display = archived.length ? 'table' : 'none';
    archivedEmpty.style.display = archived.length ? 'none' : 'block';

    loading.style.display = 'none';
    rosterContent.style.display = 'block';
  };

  try {
    const [players] = await Promise.all([apiGet('getPlayers'), loadLinkedPlayers()]);
    writeCache('getPlayers', null, players);
    draw(players);
  } catch (err) {
    // Offline: the list as this phone last saw it, like the other pages (Phase 31).
    const saved = readCache('getPlayers', null);
    if (saved) { draw(saved); return; }
    loading.className = 'status error';
    loading.textContent = 'Error loading players: ' + err.message;
  }
}

async function setArchived(playerId, name, archived, btn) {
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = archived ? 'Archiving…' : 'Unarchiving…';

  const statusEl = document.getElementById('status');
  try {
    const passcode = await getOrPromptPasscode();
    if (!passcode) {
      btn.disabled = false;
      btn.textContent = originalText;
      return;
    }
    await apiPost(archived ? 'archivePlayer' : 'unarchivePlayer', { passcode, playerId });
    invalidateAllCache();
    statusEl.className = 'status success';
    statusEl.textContent = `${name} ${archived ? 'archived' : 'unarchived'}.`;
    await loadPlayersList();
  } catch (err) {
    if (passcodeRefused(err.message)) clearStoredPasscode();
    btn.disabled = false;
    btn.textContent = originalText;
    statusEl.className = 'status error';
    statusEl.textContent = `Error ${archived ? 'archiving' : 'unarchiving'} ${name}: ` + err.message;
  }
}

let addingPlayer = false; // a double tap adds them once, instead of saying "already on the list" about the first tap
document.getElementById('add-btn').addEventListener('click', async () => {
  if (addingPlayer) return;
  const statusEl = document.getElementById('status');
  const name = document.getElementById('name').value.trim().replace(/\s+/g, ' ');

  if (name.split(' ').length < 2) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Enter both a first and last name.';
    return;
  }

  statusEl.className = 'status';
  statusEl.textContent = 'Saving…';
  addingPlayer = true;

  try {
    const passcode = await getOrPromptPasscode();
    if (!passcode) {
      statusEl.className = '';
      statusEl.textContent = '';
      return;
    }
    await apiPost('addPlayer', { passcode, name });
    invalidateAllCache();
    statusEl.className = 'status success';
    statusEl.textContent = `Added ${name}.`;
    document.getElementById('name').value = '';
    await loadPlayersList();
  } catch (err) {
    if (passcodeRefused(err.message)) clearStoredPasscode();
    statusEl.className = 'status error';
    statusEl.textContent = 'Error: ' + err.message;
  } finally {
    addingPlayer = false;
  }
});

loadPlayersList();
// Unlocking (or locking) as admin shows or hides who has an account.
let adminShown = isAdminUnlocked();
window.addEventListener(ADMIN_MODE_EVENT, (e) => {
  const unlocked = Boolean(e.detail && e.detail.unlocked);
  if (unlocked === adminShown) return;
  adminShown = unlocked;
  if (!unlocked) linkedPlayerIds = new Set();
  loadPlayersList();
});
