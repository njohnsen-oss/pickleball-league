// The Code.gs deploy script (.github/scripts/deploy-code-gs.js) against a fake
// Google: right calls in the right order, other project files kept, no-op when
// nothing changed, rollback touches only the deployment.
const assert = require('assert');
const { readCreds, deploy } = require(__dirname + '/../../.github/scripts/deploy-code-gs.js');

// clasp 3 and clasp 2 sign-in files (fake values).
const v3 = JSON.stringify({ tokens: { default: { client_id: 'cid', client_secret: 'csec', refresh_token: 'rt3', type: 'authorized_user' } } });
const v2 = JSON.stringify({ token: { access_token: 'x', refresh_token: 'rt2' }, oauth2ClientSettings: { clientId: 'cid2', clientSecret: 'csec2' } });
assert.deepStrictEqual(readCreds(v3), { clientId: 'cid', clientSecret: 'csec', refreshToken: 'rt3' });
assert.deepStrictEqual(readCreds(v2), { clientId: 'cid2', clientSecret: 'csec2', refreshToken: 'rt2' });
assert.throws(() => readCreds('not json'), /not valid JSON/);
assert.throws(() => readCreds('{}'), /no refresh token/);

function fakeGoogle({ remoteCode = 'old code', apiOff = false } = {}) {
  const calls = [];
  const files = [{ name: 'appsscript', type: 'JSON', source: '{"webapp":{}}' }, { name: 'Code', type: 'SERVER_JS', source: remoteCode }, { name: 'Extra', type: 'SERVER_JS', source: 'x' }];
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetchImpl = async (url, opt = {}) => {
    const method = opt.method || 'GET';
    calls.push({ method, url: url.replace('https://script.googleapis.com/v1/projects/', ''), body: opt.body });
    if (url.includes('oauth2')) return reply(200, { access_token: 'at' });
    if (apiOff) return reply(403, { error: { message: 'User has not enabled the Apps Script API.' } });
    if (method === 'GET' && url.endsWith('/deployments/D1')) return reply(200, { deploymentConfig: { versionNumber: 32 } });
    if (method === 'GET' && url.endsWith('/content')) return reply(200, { files: JSON.parse(JSON.stringify(files)) });
    if (method === 'PUT' && url.endsWith('/content')) return reply(200, {});
    if (method === 'POST' && url.endsWith('/versions')) return reply(200, { versionNumber: 33 });
    if (method === 'PUT' && url.endsWith('/deployments/D1')) return reply(200, {});
    return reply(404, { error: { message: 'unexpected ' + method + ' ' + url } });
  };
  return { calls, fetchImpl };
}
const creds = readCreds(v3);
const quiet = () => {};

(async () => {
  // New code: content replaced (other files kept), new version, same deployment moved to it.
  let g = fakeGoogle();
  let r = await deploy({ scriptId: 'S1', deploymentId: 'D1', label: 'TEST', code: 'new code', creds, fetchImpl: g.fetchImpl, log: quiet });
  assert.deepStrictEqual(r, { before: 32, after: 33, changed: true });
  assert.deepStrictEqual(g.calls.map((c) => `${c.method} ${c.url.split('?')[0]}`), [
    'POST https://oauth2.googleapis.com/token', 'GET S1/deployments/D1', 'GET S1/content', 'PUT S1/content', 'POST S1/versions', 'PUT S1/deployments/D1']);
  const pushed = JSON.parse(g.calls[3].body).files;
  assert.deepStrictEqual(pushed.map((f) => f.name), ['appsscript', 'Code', 'Extra']);
  assert.equal(pushed.find((f) => f.name === 'Code').source, 'new code');
  assert.equal(pushed.find((f) => f.name === 'appsscript').source, '{"webapp":{}}');
  assert.equal(JSON.parse(g.calls[5].body).deploymentConfig.versionNumber, 33);

  // Same code already there: nothing written.
  g = fakeGoogle({ remoteCode: 'same' });
  r = await deploy({ scriptId: 'S1', deploymentId: 'D1', label: 'TEST', code: 'same', creds, fetchImpl: g.fetchImpl, log: quiet });
  assert.equal(r.changed, false);
  assert.ok(!g.calls.some((c) => c.method !== 'GET' && !c.url.includes('oauth2')));

  // Rollback: no content calls, deployment pointed at the old version.
  g = fakeGoogle();
  r = await deploy({ scriptId: 'S1', deploymentId: 'D1', label: 'LIVE', rollback: '31', code: 'ignored', creds, fetchImpl: g.fetchImpl, log: quiet });
  assert.deepStrictEqual(r, { before: 32, after: 31, changed: true });
  assert.ok(!g.calls.some((c) => c.url.includes('/content') || c.url.includes('/versions')));
  await assert.rejects(deploy({ scriptId: 'S1', deploymentId: 'D1', label: 'LIVE', rollback: 'abc', code: 'x', creds, fetchImpl: fakeGoogle().fetchImpl, log: quiet }), /needs a version number/);

  // Apps Script API switched off: says how to fix it.
  g = fakeGoogle({ apiOff: true });
  await assert.rejects(deploy({ scriptId: 'S1', deploymentId: 'D1', label: 'TEST', code: 'x', creds, fetchImpl: g.fetchImpl, log: quiet }), /usersettings/);

  console.log('DEPLOY SCRIPT TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
