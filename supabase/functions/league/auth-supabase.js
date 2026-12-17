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

const CODE_DIDNT_WORK = 'That code didn’t work or has expired. Check the newest email, or ask for a new code.';
const TOO_MANY_EMAILS = 'Too many sign-in emails were sent just now. Wait a few minutes, then ask for a new code.';
const SIGN_IN_AGAIN = 'Your sign-in has run out. Sign in again.';
const AUTH_DOWN = 'Sign-in isn’t working right now. Try again in a moment.';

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
