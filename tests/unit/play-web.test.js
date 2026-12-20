// Phase 18h: the Play Store version of the web app (play-web/). Checks it
// opens this site, that its link handshake, share target and package name
// line up with the site and the native app, and that no key is in the repo.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const unescape = (s) => s.replace(/\\"/g, '"');
const xmlString = (xml, name) => {
  const m = xml.match(new RegExp(`<string name="${name}"[^>]*>([^<]*)</string>`));
  assert.ok(m, `strings.xml has ${name}`);
  return unescape(m[1]);
};

const gradle = read('play-web/app/build.gradle.kts');
const manifestXml = read('play-web/app/src/main/AndroidManifest.xml');
const strings = read('play-web/app/src/main/res/values/strings.xml');
const siteManifest = JSON.parse(read('manifest.json'));
const nativeGradle = read('android/app/build.gradle.kts');

// Its own package name, never the native app's (both can't be the same app).
const appId = gradle.match(/applicationId = "([^"]+)"/)[1];
const nativeId = nativeGradle.match(/applicationId = "([^"]+)"/)[1];
assert.strictEqual(appId, 'com.njohnsen.pickleballers.web');
assert.notStrictEqual(appId, nativeId, 'not the native app\'s package');
assert.ok(/targetSdk = (3[6-9]|[4-9]\d)/.test(gradle), 'targets Android 16 or later for Google Play');

// Opens the site's start page.
const host = gradle.match(/val siteHost = "([^"]+)"/)[1];
const launch = new URL(xmlString(strings, 'launch_url'));
assert.strictEqual(launch.protocol, 'https:');
assert.strictEqual(launch.host, host, 'opens the same site its links point at');
assert.strictEqual(launch.pathname, '/pickleball-league/' + siteManifest.start_url, 'opens the start page');
assert.ok(manifestXml.includes('com.google.androidbrowserhelper.trusted.LauncherActivity'), 'launches as a Trusted Web Activity');
assert.ok(manifestXml.includes('android:host="${siteHost}"') && manifestXml.includes('android:pathPrefix="/pickleball-league/"'), 'league links open in the app');

// The app's half of the link handshake names the same site, and the site's
// half (the template) names this package.
const statements = JSON.parse(xmlString(strings, 'asset_statements'));
assert.strictEqual(statements[0].target.site, `https://${host}`);
assert.deepStrictEqual(statements[0].relation, ['delegate_permission/common.handle_all_urls']);
const links = JSON.parse(read('play-web/assetlinks.json.template'));
assert.strictEqual(links[0].target.package_name, appId);
assert.deepStrictEqual(links[0].relation, statements[0].relation);
assert.strictEqual(links[0].target.namespace, 'android_app');

// Sharing into the Play app goes to the same page as the installed web app.
const share = JSON.parse(xmlString(strings, 'share_target'));
const siteShare = siteManifest.share_target;
assert.strictEqual(share.action, `https://${host}/pickleball-league/${siteShare.action}`);
assert.strictEqual(share.method, siteShare.method);
assert.deepStrictEqual(share.params, siteShare.params);
assert.ok(fs.existsSync(path.join(ROOT, siteShare.action)), 'share page exists');

// Every resource the manifest names exists.
const res = path.join(ROOT, 'play-web/app/src/main/res');
for (const [, type, name] of manifestXml.matchAll(/@(mipmap|drawable|xml|color|string)\/(\w+)/g)) {
  const found = type === 'string' || type === 'color'
    ? fs.readdirSync(path.join(res, 'values')).some((f) => read(path.relative(ROOT, path.join(res, 'values', f))).includes(`name="${name}"`))
    : fs.readdirSync(res).filter((d) => d.startsWith(type)).some((d) => fs.readdirSync(path.join(res, d)).some((f) => f.split('.')[0] === name));
  assert.ok(found, `@${type}/${name} exists`);
}

// The repo is public: signing comes from GitHub secrets, never a file here.
const all = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : [path.join(dir, e.name)]));
for (const f of all(path.join(ROOT, 'play-web'))) {
  assert.ok(!/\.(jks|keystore|p12|pem)$/.test(f), `no key file in the repo: ${f}`);
}
assert.ok(gradle.includes('System.getenv("ANDROID_KEYSTORE_PATH")'), 'signing key comes from the environment');
assert.ok(!/storePassword = "/.test(gradle), 'no password in the build file');

console.log('play-web: all checks passed');
