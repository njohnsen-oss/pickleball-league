// Player sign-in (Phase 17): the few Supabase Auth calls the league function
// makes for players. Plain fetch to the project's own Auth server, so the
// site never needs a key and each project (live or TEST) signs players in
// to itself. Never logs a token or key.
//
// createSupabaseAuth({ url, anonKey, serviceKey, fetch }) returns
//   sendCode(email)          emails a 6-digit code (new emails get an account)
//   verifyCode(email, code)  -> session { accessToken, refreshToken, expiresAt, user }
//   refresh(refreshToken)    -> session
//   getUser(accessToken)     -> { id, email } or null
//   deleteUser(userId)
//   signInPassword(email, password) -> session   (Phase 17c)
//   setPassword(accessToken, password)            (Phase 17c)

const CODE_DIDNT_WORK = 'That code didn’t work or has expired. Check the newest email, or ask for a new code.';
const TOO_MANY_EMAILS = 'Too many sign-in emails were sent just now. Wait a few minutes, then ask for a new code.';
const SIGN_IN_AGAIN = 'Your sign-in has run out. Sign in again.';
const AUTH_DOWN = 'Sign-in isn’t working right now. Try again in a moment.';
const EMAIL_NOT_SENT = 'The league couldn’t send the email just now. Tell the league admin, who can check the email settings.';
const LOGIN_DIDNT_WORK = 'That username or password didn’t work. Check them, or sign in with an email code instead.';

function fail(message, extra) {
  const err = new Error(message);
  if (extra) Object.assign(err, extra);
  throw err;
}

export function createSupabaseAuth({ url, anonKey, serviceKey, fetch: fetchFn = fetch }) {
  const base = String(url || '').replace(/\/+$/, '') + '/auth/v1';
  const publicKey = anonKey || serviceKey;

  function headers(key, bearer) {
    const h = { apikey: key, 'Content-Type': 'application/json' };
    if (bearer) h.Authorization = 'Bearer ' + bearer;
    return h;
  }

  async function call(path, { method = 'POST', body, key = publicKey, bearer } = {}) {
    let res;
    try {
      res = await fetchFn(base + path, {
        method,
        headers: headers(key, bearer),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (_err) {
      fail(AUTH_DOWN);
    }
    let data = null;
    try { data = await res.json(); } catch (_err) { data = null; }
    return { status: res.status, ok: res.ok, data: data || {} };
  }

  function errorCode(r) {
    return String(r.data.error_code || r.data.code || r.data.error || '');
  }

  function sessionOf(data) {
    if (!data.access_token || !data.refresh_token || !data.user) fail(AUTH_DOWN);
    const expiresAt = data.expires_at
      ? Number(data.expires_at)
      : Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt,
      user: { id: data.user.id, email: data.user.email || '' },
    };
  }

  return {
    async sendCode(email) {
      const r = await call('/otp', { body: { email, create_user: true } });
      if (r.ok) return;
      if (r.status === 429 || /rate_limit/.test(errorCode(r))) fail(TOO_MANY_EMAILS);
      if (/signup_disabled|otp_disabled|email_provider_disabled/.test(errorCode(r))) {
        fail('Email sign-in isn’t turned on for this league yet. Ask the league admin.');
      }
      // A 500 from /otp is almost always the email service turning it down.
      if (r.status >= 500) fail(EMAIL_NOT_SENT);
      fail(AUTH_DOWN);
    },

    async signInPassword(email, password) {
      const r = await call('/token?grant_type=password', { body: { email, password } });
      if (r.ok) return sessionOf(r.data);
      if (r.status === 429) fail('Too many tries just now. Wait a few minutes, then try again.');
      if (r.status >= 500) fail(AUTH_DOWN);
      if (/email_not_confirmed/.test(errorCode(r))) fail('Sign in with an email code first to confirm your email.');
      fail(LOGIN_DIDNT_WORK, { wrongGuess: true });
    },

    async setPassword(accessToken, password) {
      const r = await call('/user', { method: 'PUT', bearer: accessToken, body: { password } });
      if (r.ok || /same_password/.test(errorCode(r))) return;
      if (r.status === 401 || r.status === 403) fail(SIGN_IN_AGAIN);
      if (/weak_password/.test(errorCode(r)) || r.status === 422) {
        fail('Pick a stronger password: at least 8 characters, and not a common one.');
      }
      if (/reauthentication/.test(errorCode(r))) fail('Sign in again with an email code, then set your password.');
      fail(AUTH_DOWN);
    },

    async verifyCode(email, code) {
      const r = await call('/verify', { body: { type: 'email', email, token: code } });
      if (r.ok) return sessionOf(r.data);
      if (r.status === 429) fail('Too many tries just now. Wait a few minutes, then try again.');
      if (r.status >= 500) fail(AUTH_DOWN);
      fail(CODE_DIDNT_WORK, { wrongGuess: true });
    },

    async refresh(refreshToken) {
      const r = await call('/token?grant_type=refresh_token', { body: { refresh_token: refreshToken } });
      if (r.ok) return sessionOf(r.data);
      if (r.status >= 500 || r.status === 429) fail(AUTH_DOWN);
      fail(SIGN_IN_AGAIN);
    },

    async getUser(accessToken) {
      const r = await call('/user', { method: 'GET', bearer: accessToken });
      if (r.ok && r.data.id) return { id: r.data.id, email: r.data.email || '' };
      if (r.status >= 500 || r.status === 429) fail(AUTH_DOWN);
      return null;
    },

    // Phase 19, TEST project only (platform.js checks the test_logins flag
    // and that the account is a made-up test account): a session for a test
    // account with no email sent and no password. Supabase makes a one-time
    // code for the account, which is used straight away.
    async testSession(email) {
      if (!serviceKey) fail(AUTH_DOWN);
      const bearer = /^eyJ/.test(serviceKey) ? serviceKey : undefined;
      const link = await call('/admin/generate_link', { body: { type: 'magiclink', email }, key: serviceKey, bearer });
      const otp = link.ok ? String(link.data.email_otp || (link.data.properties && link.data.properties.email_otp) || '') : '';
      if (!otp) fail(AUTH_DOWN);
      const r = await call('/verify', { body: { type: 'magiclink', email, token: otp } });
      if (r.ok) return sessionOf(r.data);
      const r2 = await call('/verify', { body: { type: 'email', email, token: otp } });
      if (r2.ok) return sessionOf(r2.data);
      fail(AUTH_DOWN);
    },

    async deleteUser(userId) {
      if (!serviceKey) fail(AUTH_DOWN);
      // Legacy service keys are JWTs and go in Authorization too; new
      // secret keys (sb_secret_...) go in apikey only.
      const bearer = /^eyJ/.test(serviceKey) ? serviceKey : undefined;
      const r = await call('/admin/users/' + encodeURIComponent(userId), { method: 'DELETE', key: serviceKey, bearer });
      if (!r.ok && r.status !== 404) fail('Your account couldn’t be deleted just now. Try again in a moment.');
    },
  };
}
