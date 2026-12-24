TESTS
=====

GitHub runs these on every push (Actions > "Site"). The site only publishes
when they all pass.

Run them on your own computer (needs Node 22):
  cd tests
  npm ci
  npx playwright install chromium
  npm test                     everything (about 5 minutes)
  node run-all.js teams        only tests with "teams" in the path
  node run-all.js unit/        only the fast unit tests

What's here
  unit/      Scoring engine, ratings, matchmaker, brackets, teams, and the
             real Code.gs (run against fake sheets, no Google needed).
  pages/     The real pages in a headless Chrome: phone, TV and watch flows.
  helpers/   fake-backend.js  runs Code.gs against in-memory sheets
             browser.js       blocks any call to the real league backend
             read-qr.js       reads a drawn QR code back into its link
             check.js         turns what a test saw into pass/fail
  fixtures/  95 real league games with made-up player names.

Test data is never the live league: player names are invented and every call
to the real Apps Script URL is blocked (a test that tries one fails).

When a test fails, the log shows each check that missed, what it expected,
and what it saw. Page tests get one automatic retry for slow machines.

Screenshots: set SHOTS=1 when running a single page test to save PNGs in tests/.

Safari's engine: npx playwright install webkit, then TEST_BROWSER=webkit
node run-all.js effects. It's close to an iPhone, but not the same thing.
