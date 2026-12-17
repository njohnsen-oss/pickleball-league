// Phase 9b: the passcode try limit in the Supabase backend.
// 5 wrong passcodes from one network address within 10 minutes refuses every
// passcode from that address for 2 minutes; the right passcode clears the count.
// Runs on the in-memory store with a fake clock. Passcodes here are made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';
const TOO_MANY = /Too many wrong passcode tries/;

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));

  let clock = Date.parse('2026-12-16T18:00:00Z');
  const now = () => new Date(clock);
  const store = createMemoryStore({ now: () => clock });
  const handle = createHandler({ store, env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {} });
  const post = (body, client = '203.0.113.7') => handle({ method: 'POST', body: JSON.stringify(body), client });
  const verify = (passcode, client) => post({ action: 'verifyAdmin', passcode }, client);
  const minutes = (m) => { clock += m * 60 * 1000; };
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };

  // 1. Four wrong tries: plain "Incorrect passcode", nothing locked yet.
  for (let i = 0; i < 4; i++) ok(/Incorrect passcode/.test((await verify('nope' + i)).error), 'wrong try ' + (i + 1));
  ok((await verify(S)).role === 'scorer', 'right passcode still works after 4 wrong');

  // 2. The right passcode cleared the count: 4 more wrong tries still don't lock.
  for (let i = 0; i < 4; i++) await verify('again' + i);
  ok((await verify(A)).role === 'admin', 'count was cleared by the right passcode');

  // 3. The 5th wrong try in 10 minutes locks: it, and even the right passcode, are refused.
  for (let i = 0; i < 4; i++) await verify('guess' + i);
  ok(TOO_MANY.test((await verify('guess4')).error), '5th wrong try says too many');
  ok(TOO_MANY.test((await verify(A)).error), 'right passcode refused while locked');
  ok(TOO_MANY.test((await post({ action: 'logGame', passcode: S })).error), 'writes refused while locked');
  const tap = await post({ action: 'liveTap', tap: 'Point', passcode: S });
  ok(TOO_MANY.test(tap.text || ''), 'watch taps get the message as text');

  // 4. Tries made while locked aren't counted (the lock doesn't keep growing).
  ok(store.db.passcodeTries.filter((t) => !t.cleared).length === 5, 'refused tries are not recorded');

  // 5. Another network isn't affected.
  ok((await verify(S, '198.51.100.20')).role === 'scorer', 'other address unaffected');

  // 6. After 2 minutes the right passcode works again and clears the count.
  minutes(1.9);
  ok(TOO_MANY.test((await verify(A)).error), 'still locked at 1.9 minutes');
  minutes(0.2);
  const back = await verify(A);
  ok(back.role === 'admin', 'right passcode works after 2 minutes');

  // 7. Admin sees how many wrong tries came in over the last day (cleared ones included).
  ok(back.wrongTriesToday === 13, 'admin sees wrong tries today: ' + back.wrongTriesToday);
  ok((await verify(S)).wrongTriesToday === undefined, 'scorer does not see the count');

  // 8. Wrong tries spread out over more than 10 minutes never lock.
  for (let i = 0; i < 8; i++) { await verify('slow' + i); minutes(3); }
  ok((await verify(S)).role === 'scorer', 'one wrong try every 3 minutes never locks');

  // 9. Sending no passcode isn't a wrong try (reads and forgotten fields don't count).
  for (let i = 0; i < 6; i++) await post({ action: 'logGame' });
  ok((await verify(S)).role === 'scorer', 'missing passcode does not count');

  // 10. The stored key is a hash, never the address.
  ok(store.db.passcodeTries.every((t) => /^[0-9a-f]{32}$/.test(t.key) && !t.key.includes('203')), 'addresses are stored hashed');

  // 11. After a day the old tries drop out of the count; rows older than 2 days are deleted.
  minutes(3 * 24 * 60);
  await verify('late');
  ok(store.db.passcodeTries.length === 1, 'old rows pruned');

  // 12. No client given (older callers, other tests): no limit at all.
  for (let i = 0; i < 7; i++) await handle({ method: 'POST', body: JSON.stringify({ action: 'verifyAdmin', passcode: 'x' + i }) });
  ok((await handle({ method: 'POST', body: JSON.stringify({ action: 'verifyAdmin', passcode: A }) })).role === 'admin', 'no client, no limit');

  // 13. Wrong tries sent all at once still lock: of 8 sent together, at most
  // 5 get the plain answer, and the address is locked straight after.
  // The database answers over the network, so here each read is taken first
  // and handed back a moment later, the way parallel requests see it.
  minutes(3 * 24 * 60);
  const readTries = store.passcodeTries;
  store.passcodeTries = async (...args) => {
    const rows = await readTries(...args);
    await new Promise((r) => setTimeout(r, 5));
    return rows;
  };
  const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => verify('burst' + i, '192.0.2.50')));
  const plain = burst.filter((r) => /Incorrect passcode/.test(r.error || '')).length;
  ok(plain <= 5, 'a burst gets at most 5 plain answers: ' + plain);
  ok(TOO_MANY.test((await verify(A, '192.0.2.50')).error), 'locked right after a burst');

  console.log(`PASS passcode-limit: ${checks} checks`);
})().catch((err) => {
  console.log('FAIL passcode-limit: ' + err.message);
  process.exitCode = 1;
});
