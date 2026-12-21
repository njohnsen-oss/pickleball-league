// Phase 19, TEST PROJECT ONLY: makes the test accounts' leagues on the TEST
// backend, the same way the practice copy (js/demo-backend.mjs) does, by
// signing in as each test account and using the app's own actions.
// Run after supabase/test-only/phase19_test_accounts.sql:
//   node tests/tools/seed-test-leagues.js https://dyctyyfhuxmrihgarfrm.supabase.co/functions/v1/league
// (Behind a proxy: NODE_USE_ENV_PROXY=1 node ...). Refuses the live project.
// Every name is made up. Running it twice makes "-2" copies of the leagues.

const LIVE_REF = 'tgrolwvczrxyaywkvhmn';
const url = process.argv[2] || '';
if (!/^https:\/\/[a-z]+\.supabase\.co\/functions\/v1\/league$/.test(url) || url.includes(LIVE_REF)) {
  console.error('Give the TEST league function URL. The live project is refused.');
  process.exit(1);
}

async function post(body) {
  const res = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  const data = await res.json();
  if (data && data.error) throw new Error(body.action + ': ' + data.error);
  return data;
}

const FIRST = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Harper', 'Indy', 'Jules', 'Kai', 'Lane'];

(async () => {
  const list = await post({ action: 'testAccounts' });
  if (!list.available) throw new Error('Test sign-in is off. Run the test-only SQL first.');
  const acct = {};
  for (const a of list.accounts) {
    const s = await post({ action: 'testSignIn', userId: a.userId });
    acct[a.label] = { ...a, token: s.session.accessToken };
  }
  const tok = (label) => acct[label].token;
  const leagues = [
    ['Free Owner', 'Free Test League', 'Free', 11, 'Fran Free'],
    ['Lite Owner', 'Lite Test League', 'Lite', 8, 'Owner Lite'],
    ['Pro Owner', 'Pro Test League', 'Pro', 9, 'Owner Pro'],
    ['Club Owner', 'Club Test League', 'Club', 8, 'Owner Club'],
  ];
  const made = {};
  for (const [owner, name, last, size, me] of leagues) {
    if (acct[owner].leagues.length) { console.log(owner + ' already has a league; skipped'); continue; }
    const res = await post({ action: 'createLeague', session: tok(owner), name, playerName: me, isPublic: last === 'Lite' });
    const slug = res.league.slug;
    made[owner] = res.league;
    const roster = FIRST.slice(0, size - 1).map((f) => f + ' ' + last);
    for (const n of roster) await post({ action: 'addPlayer', league: slug, session: tok(owner), name: n });
    for (let i = 0; i < 6; i++) {
      const p = [0, 1, 2, 3].map((k) => roster[(i + k) % roster.length]);
      await post({ action: 'logGame', league: slug, session: tok(owner), requestId: 'seed-' + slug + '-' + i, date: new Date(Date.now() - (6 - i) * 864e5).toISOString(), format: 'Doubles', sideAPlayers: [p[0], p[1]], sideBPlayers: [p[2], p[3]], scoreA: 11, scoreB: 4 + i });
    }
    console.log('made ' + name + ' (/' + slug + ')');
  }
  // Their plans come from comp plans, not the trial that starting a league gave them.
  for (const owner of ['Free Owner', 'Lite Owner', 'Pro Owner', 'Club Owner']) {
    await post({ action: 'opSetAccountPlan', session: tok('Test Operator'), userId: acct[owner].userId, plan: acct[owner].plan === 'free' ? null : acct[owner].plan, endTrial: true });
  }
  // The Pro league's admin, scorer and player.
  if (made['Pro Owner']) {
    const pro = made['Pro Owner'];
    for (const [label, role, player] of [['Pro Admin', 'admin', 'Ari Admin'], ['Pro Scorer', 'scorer', 'Sky Scorer'], ['Pat Player', 'player', 'Pat Player']]) {
      await post({ action: 'joinLeague', session: tok(label), code: pro.inviteCode, playerName: player });
      if (role !== 'player') await post({ action: 'setMemberRole', league: pro.slug, session: tok('Pro Owner'), userId: acct[label].userId, role });
    }
    console.log('Pro league: admin, scorer and player added');
  }
  console.log('Done.');
})().catch((e) => { console.error(e.message); process.exit(1); });
