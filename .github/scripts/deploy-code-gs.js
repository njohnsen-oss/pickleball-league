// Deploys the repo's Code.gs to one Apps Script project and moves its existing
// web app deployment (same URL) to the new version. Used by code-gs.yml.
//
//   node deploy-code-gs.js --script <scriptId> --deployment <deploymentId> --label TEST
//   node deploy-code-gs.js ... --rollback 31     point the deployment at version 31
//
// Sign-in comes from the CLASPRC_JSON secret: the ~/.clasprc.json file that
// `clasp login` writes (clasp 2 or 3). It is never printed.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = 'https://script.googleapis.com/v1/projects/';

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1];
  return out;
}

// Pulls client id/secret and refresh token out of either clasprc shape.
function readCreds(raw) {
  let j;
  try { j = JSON.parse(raw); } catch (e) { throw new Error('CLASPRC_JSON is not valid JSON. Copy the whole ~/.clasprc.json file into the secret.'); }
  const t3 = j.tokens && (j.tokens.default || Object.values(j.tokens)[0]);
  if (t3 && t3.refresh_token) return { clientId: t3.client_id, clientSecret: t3.client_secret, refreshToken: t3.refresh_token };
  if (j.token && j.token.refresh_token && j.oauth2ClientSettings) {
    return { clientId: j.oauth2ClientSettings.clientId, clientSecret: j.oauth2ClientSettings.clientSecret, refreshToken: j.token.refresh_token };
  }
  throw new Error('CLASPRC_JSON has no refresh token. Run `npx @google/clasp login` again and copy the new file.');
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);

async function deploy({ scriptId, deploymentId, label, rollback, code, creds, fetchImpl = fetch, log = console.log }) {
  const tok = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: creds.refreshToken, grant_type: 'refresh_token' }).toString(),
  }).then((r) => r.json());
  if (!tok.access_token) throw new Error(`Google sign-in refused (${tok.error || 'no token'}). Run clasp login again and update the CLASPRC_JSON secret.`);
  const call = async (method, url, body) => {
    const r = await fetchImpl(API + url, { method, headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j.error && j.error.message) || r.status;
      if (/has not been used|is disabled|User has not enabled/.test(String(msg))) throw new Error('Turn on the Apps Script API at https://script.google.com/home/usersettings, then run this again.');
      throw new Error(`${method} ${url.split('/').slice(1).join('/') || 'project'}: ${msg}`);
    }
    return j;
  };

  const dep = await call('GET', `${scriptId}/deployments/${deploymentId}`);
  const before = dep.deploymentConfig && dep.deploymentConfig.versionNumber;
  log(`${label}: deployment is on version ${before}`);

  if (rollback !== undefined && rollback !== '' && !/^[1-9]\d*$/.test(String(rollback))) throw new Error(`Rollback needs a version number, got "${rollback}"`);
  let version = rollback ? Number(rollback) : 0;
  if (!version) {
    const content = await call('GET', `${scriptId}/content`);
    const file = (content.files || []).find((f) => f.name === 'Code' && f.type === 'SERVER_JS');
    if (!file) throw new Error(`${label}: no Code.gs in the project (found ${(content.files || []).map((f) => f.name).join(', ')})`);
    if (file.source === code) {
      log(`${label}: Code.gs already matches the repo (${sha(code)}). Nothing to do.`);
      return { before, after: before, changed: false };
    }
    log(`${label}: Code.gs ${sha(file.source)} -> ${sha(code)}`);
    file.source = code;
    await call('PUT', `${scriptId}/content`, { files: content.files });
    const v = await call('POST', `${scriptId}/versions`, { description: `From GitHub ${process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : ''}`.trim() });
    version = v.versionNumber;
    log(`${label}: saved as version ${version}`);
  }
  await call('PUT', `${scriptId}/deployments/${deploymentId}`, {
    deploymentConfig: { scriptId, versionNumber: version, manifestFileName: 'appsscript', description: rollback ? `Rolled back to ${version}` : `GitHub ${process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 7) : ''}`.trim() },
  });
  log(`${label}: deployment moved from version ${before} to ${version} (same URL)`);
  return { before, after: version, changed: true };
}

// The deployed web app answers like it did before.
async function smoke(deploymentId, label, fetchImpl = fetch, log = console.log) {
  const url = `https://script.google.com/macros/s/${deploymentId}/exec?action=getLeagueName&_=${Date.now()}`;
  for (let i = 0; i < 5; i += 1) {
    const j = await fetchImpl(url).then((r) => r.json()).catch(() => null);
    if (j && j.name) { log(`${label}: web app answers ("${j.name}")`); return true; }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`${label}: the web app didn't answer getLeagueName after the deploy. Roll back with the rollback box.`);
}

module.exports = { readCreds, deploy, smoke };

if (require.main === module) {
  (async () => {
    const a = args(process.argv.slice(2));
    if (!a.script || !a.deployment) throw new Error('Needs --script and --deployment');
    if (!process.env.CLASPRC_JSON) throw new Error('The CLASPRC_JSON secret is missing. See RUNBOOK.txt, "Deploy Code.gs from GitHub".');
    const code = fs.readFileSync(path.join(__dirname, '..', '..', 'Code.gs'), 'utf8');
    await deploy({ scriptId: a.script, deploymentId: a.deployment, label: a.label || 'Apps Script', rollback: a.rollback, code, creds: readCreds(process.env.CLASPRC_JSON) });
    await smoke(a.deployment, a.label || 'Apps Script');
  })().catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
