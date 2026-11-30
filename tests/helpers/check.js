// Turns what a page test saw into pass/fail. Each expected value is either the
// exact value (compared deeply), a RegExp for text, or a function that returns
// true when the value is right. Any miss sets a failing exit code.
const { isDeepStrictEqual } = require('util');

function blockedLeaks() {
  try { return require('./browser').leaks; } catch (e) { return []; }
}

function finish(name, total, fails, seen) {
  const leaks = blockedLeaks();
  if (leaks.length) fails.push({ check: 'never calls the real backend', got: leaks });
  if (fails.length) {
    console.log(`FAIL ${name}: ${fails.length} of ${total + (leaks.length ? 1 : 0)} checks failed`);
    console.log(JSON.stringify(fails, null, 1));
    if (seen) console.log('Seen:', JSON.stringify(seen, null, 1));
    process.exitCode = 1;
  } else {
    console.log(`PASS ${name}: ${total} checks`);
  }
}

function verify(name, actual, expected) {
  const fails = [];
  for (const [key, want] of Object.entries(expected)) {
    const got = actual[key];
    let ok;
    try {
      if (typeof want === 'function') ok = want(got, actual);
      else if (want instanceof RegExp) ok = typeof got === 'string' && want.test(got);
      else ok = isDeepStrictEqual(got, want);
    } catch (e) { ok = false; }
    if (!ok) fails.push({ check: key, want: typeof want === 'function' ? want.toString() : want instanceof RegExp ? String(want) : want, got });
  }
  finish(name, Object.keys(expected).length, fails, fails.length ? actual : null);
}

// For tests that already collect { name, ok, detail } results as they go.
function report(name, results, errors) {
  const fails = results.filter((r) => !r.ok).map((r) => ({ check: r.name, got: r.detail }));
  if (errors && errors.length) fails.push({ check: 'no page errors', got: errors });
  finish(name, results.length + 1, fails);
}

module.exports = { verify, report };
