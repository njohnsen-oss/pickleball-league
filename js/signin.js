// signin.html: email code sign-in, invite links, check-in, name, sign out,
// delete account. See js/auth.js.

const PENDING_CLAIM_KEY = 'pickleballPendingClaim';
const PENDING_EMAIL_KEY = 'pickleballSignInEmail';

const $ = (id) => document.getElementById(id);

function showStatus(text, kind) {
  const el = $('signin-status');
  el.style.display = text ? 'block' : 'none';
  el.className = 'status' + (kind ? ' ' + kind : '');
  el.textContent = text || '';
}

function showStep(step) {
  ['email-step', 'code-step', 'account-step'].forEach((id) => {
    $(id).style.display = id === step ? 'block' : 'none';
  });
}

function pendingClaim() {
  try { return sessionStorage.getItem(PENDING_CLAIM_KEY) || ''; } catch (err) { return ''; }
}

function setPendingClaim(code) {
  try {
    if (code) sessionStorage.setItem(PENDING_CLAIM_KEY, code);
    else sessionStorage.removeItem(PENDING_CLAIM_KEY);
  } catch (err) { /* private browsing */ }
  $('claim-note').style.display = code && !getSignIn() ? 'block' : 'none';
}

// ?claim=CODE (from an admin's invite link): keep it for after sign-in and
// take it out of the address bar.
function readClaimFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('claim');
  if (!code) return;
  setPendingClaim(code.trim());
  params.delete('claim');
  const query = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : ''));
}

// A sign-in link from the email (if the league's email has one) lands here
// with the sign-in in the address after #.
function readSessionFromHash() {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (!accessToken && !hash.get('error_description')) return false;
  window.history.replaceState({}, '', window.location.pathname + window.location.search);
  if (!accessToken || !refreshToken) {
    showStatus('That sign-in link didn’t work or has expired. Ask for a new code below.', 'error');
    return false;
  }
  const expiresAt = Number(hash.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(hash.get('expires_in') || 3600);
  saveSignIn({ accessToken, refreshToken, expiresAt }, null);
  return true;
}

function renderAccount(me) {
  showStep('account-step');
  $('account-email').textContent = me.email || '';
  const playerEl = $('account-player');
  if (me.player) {
    playerEl.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'account-player-line';
    p.append('Linked to ');
    const a = document.createElement('a');
    a.className = 'player-link';
    a.href = 'player.html?name=' + encodeURIComponent(me.player.Name);
    a.textContent = me.player.Name;
    p.appendChild(a);
    playerEl.appendChild(p);
  } else {
    playerEl.innerHTML = '<p class="field-help">Your account isn’t linked to a league player yet. Ask the league admin for an invite link, then open it on this phone.</p>';
  }
  $('claim-row').style.display = pendingClaim() && !me.player ? 'block' : 'none';
  $('claim-note').style.display = 'none';

  $('checkin-card').style.display = me.player ? 'block' : 'none';
  renderCheckIn(me);
  $('log-game-link').style.display = me.player ? '' : 'none';

  renderLogin(me);

  const nameInput = $('display-name');
  if (document.activeElement !== nameInput) nameInput.value = me.displayName || (me.player ? me.player.Name : '');
}

function renderLogin(me) {
  const userInput = $('login-username');
  if (document.activeElement !== userInput) userInput.value = me.username || '';
  $('login-help').textContent = me.username
    ? 'You sign in as ' + me.username + '. Type a new password here to change it. Forgot it? Sign in with an email code, then set a new one here.'
    : 'Set a username and password to sign in without waiting for an email.';
  $('save-login-btn').textContent = me.username ? 'Save changes' : 'Save username and password';
}

function renderCheckIn(me) {
  const btn = $('checkin-btn');
  btn.textContent = me.checkedIn ? 'Check me out' : 'I’m here';
  btn.classList.toggle('secondary', Boolean(me.checkedIn));
  $('checkin-help').textContent = me.checkedIn
    ? 'You’re checked in for tonight. Whoever runs matchmaking sees you on their list.'
    : 'Tap when you get to the courts, so whoever runs matchmaking can add you.';
}

// Phase 25: they opened a league's invite before signing in, so go back to
// it now. A player link to finish on this page comes first.
function backToInvite() {
  const code = pendingJoin();
  if (!code || pendingClaim()) return false;
  window.location.replace(inviteLink(code));
  return true;
}

async function claimIfPending() {
  const code = pendingClaim();
  if (!code) return null;
  const res = await accountPost('claimPlayer', { code });
  setPendingClaim('');
  saveSignIn(null, res.me);
  showStatus('You’re linked to ' + res.player.Name + '.', 'success');
  return res.me;
}

async function loadAccount() {
  const s = getSignIn();
  if (!s) {
    showStep(sessionStorageEmail() ? 'code-step' : 'email-step');
    $('signin-email').value = sessionStorageEmail();
    return;
  }
  if (s.me) renderAccount(s.me);
  try {
    let me = await refreshMe();
    if (!getSignIn()) return; // Sign out was tapped while this was on its way
    renderAccount(me);
    if (pendingClaim() && !me.player) {
      try {
        me = (await claimIfPending()) || me;
        renderAccount(me);
      } catch (err) {
        showStatus(err.message, 'error');
      }
    }
  } catch (err) {
    if (!getSignIn()) {
      showStep('email-step');
      showStatus(err.message, 'error');
    } else if (!s.me) {
      showStep('email-step');
      showStatus('Couldn’t load your account: ' + err.message, 'error');
    } else {
      showStatus('Couldn’t refresh your account: ' + err.message, 'error');
    }
  }
}

function sessionStorageEmail() {
  try { return sessionStorage.getItem(PENDING_EMAIL_KEY) || ''; } catch (err) { return ''; }
}

function setSessionEmail(email) {
  try {
    if (email) sessionStorage.setItem(PENDING_EMAIL_KEY, email);
    else sessionStorage.removeItem(PENDING_EMAIL_KEY);
  } catch (err) { /* private browsing */ }
}

async function sendCode(btn) {
  const email = $('signin-email').value.trim();
  if (!email) {
    showStatus('Enter your email.', 'error');
    return;
  }
  btn.disabled = true;
  showStatus('Sending…');
  try {
    const res = await apiPost('sendSignInCode', { email });
    setSessionEmail(res.email || email);
    $('code-help').textContent = 'We emailed ' + (res.email || email) + '. Tap Sign in in that email, or type its code here. It can take a minute to arrive, so check spam too.';
    showStep('code-step');
    showStatus('');
    $('signin-code').value = '';
    $('signin-code').focus();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

$('send-code-btn').addEventListener('click', (e) => sendCode(e.currentTarget));
$('signin-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCode($('send-code-btn')); });

$('resend-code-btn').addEventListener('click', (e) => {
  $('signin-email').value = sessionStorageEmail();
  sendCode(e.currentTarget);
});

$('change-email-btn').addEventListener('click', () => {
  setSessionEmail('');
  showStatus('');
  showStep('email-step');
  $('signin-email').focus();
});

async function verifyCode() {
  const btn = $('verify-code-btn');
  const code = $('signin-code').value.replace(/\s/g, '');
  if (!/^[0-9]{6,10}$/.test(code)) {
    showStatus('Enter the code from the email.', 'error');
    return;
  }
  btn.disabled = true;
  showStatus('Signing in…');
  try {
    const res = await apiPost('verifySignInCode', { email: sessionStorageEmail(), code });
    setSessionEmail('');
    saveSignIn(res.session, res.me);
    showStatus('');
    let me = res.me;
    renderAccount(me);
    if (pendingClaim() && !me.player) {
      try {
        me = (await claimIfPending()) || me;
        renderAccount(me);
      } catch (err) {
        showStatus(err.message, 'error');
      }
    } else {
      showStatus('You’re signed in.', 'success');
    }
    backToInvite();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

$('verify-code-btn').addEventListener('click', verifyCode);
$('signin-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyCode(); });

async function passwordSignIn() {
  const btn = $('password-signin-btn');
  const login = $('signin-login').value.trim();
  const password = $('signin-password').value;
  if (!login || !password) {
    showStatus('Enter your username (or email) and password.', 'error');
    return;
  }
  btn.disabled = true;
  showStatus('Signing in…');
  try {
    const res = await apiPost('passwordSignIn', { login, password });
    $('signin-password').value = '';
    saveSignIn(res.session, res.me);
    showStatus('');
    let me = res.me;
    renderAccount(me);
    if (pendingClaim() && !me.player) {
      try {
        me = (await claimIfPending()) || me;
        renderAccount(me);
      } catch (err) {
        showStatus(err.message, 'error');
      }
    } else {
      showStatus('You’re signed in.', 'success');
    }
    backToInvite();
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

$('password-signin-btn').addEventListener('click', passwordSignIn);
$('signin-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') passwordSignIn(); });

$('save-login-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const username = $('login-username').value.trim();
  const password = $('login-password').value;
  if (!username || !password) {
    showStatus('Enter a username and a password.', 'error');
    return;
  }
  btn.disabled = true;
  try {
    const res = await accountPost('setLogin', { username, password });
    $('login-password').value = '';
    const me = { ...(signedInMe() || {}), username: res.username };
    saveSignIn(null, me);
    renderLogin(me);
    showStatus('Saved. Next time, sign in as ' + res.username + ' with your password.', 'success');
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('claim-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget; // e.currentTarget is gone after the first wait
  btn.disabled = true;
  try {
    const me = await claimIfPending();
    if (me) renderAccount(me);
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('checkin-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const me = signedInMe();
  if (!me) return;
  btn.disabled = true;
  try {
    const res = await accountPost('checkIn', { here: !me.checkedIn });
    const next = { ...me, checkedIn: res.checkedIn };
    saveSignIn(null, next);
    renderCheckIn(next);
    showStatus(res.checkedIn ? 'You’re checked in.' : 'You’re checked out.', 'success');
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('save-name-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const res = await accountPost('setMyName', { name: $('display-name').value });
    const me = { ...(signedInMe() || {}), displayName: res.displayName };
    saveSignIn(null, me);
    showStatus('Saved.', 'success');
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('sign-out-btn').addEventListener('click', () => {
  clearSignIn();
  showStatus('You’re signed out on this phone.', 'success');
  showStep('email-step');
});

$('delete-account-btn').addEventListener('click', async (e) => {
  if (!window.confirm('Delete your account? This removes your sign-in. Your games and rating stay in the league. A league you run goes to its longest-serving admin.')) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await accountPost('deleteMyAccount', {});
    clearSignIn();
    showStep('email-step');
    showStatus('Your account is deleted. Your games stay in the league.', 'success');
  } catch (err) {
    showStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// Username and password sign-in shows only where the backend has it, so
// this page can go out before the live backend does.
apiGet('signInStatus')
  .then((res) => document.body.classList.toggle('passwords-available', Boolean(res && res.passwords)))
  .catch(() => {});

readClaimFromUrl();
const signedInByLink = readSessionFromHash();
setPendingClaim(pendingClaim());
$('join-note').style.display = pendingJoin() && !getSignIn() ? 'block' : 'none';
loadAccount().then(() => { if (signedInByLink && getSignIn()) backToInvite(); });

// Phase 19: on the practice copy (and on TEST with test sign-in on), point
// to the made-up test accounts on the Leagues page.
(async function offerTestAccounts() {
  try {
    const res = await apiPost('testAccounts', {});
    if (!res || !res.available) return;
    const card = document.getElementById('test-signin-card');
    if (IS_DEMO) document.getElementById('test-signin-help').textContent = 'This is the practice copy. Pick a made-up test account, or sign in below with any email: the code is always 000000.';
    card.hidden = false;
  } catch (err) { /* older backend: nothing to offer */ }
})();
