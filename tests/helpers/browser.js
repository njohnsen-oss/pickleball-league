// Launches the browser for page tests (Chromium). Every browser context gets a safety route:
// the test site, the fake backends and Google Fonts are allowed; anything else
// is blocked, and a call that would have reached the real league backend is
// recorded so the test fails (tests must never touch live data).
// TEST_BROWSER=webkit runs a page test in Safari's engine instead (needs
// `npx playwright install webkit`).
const engine = require('playwright')[process.env.TEST_BROWSER || 'chromium'];

const ALLOWED = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/|https:\/\/(mock\.backend|example\.test|fonts\.googleapis\.com|fonts\.gstatic\.com)\/|data:|blob:|about:)/;
const REAL_BACKEND = /script\.google\.com|script\.googleusercontent\.com|docs\.google\.com|sheets\.googleapis\.com|supabase\.co/;
const leaks = [];

async function guard(context) {
  // Registered first, so routes a test adds later still run before this one.
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (ALLOWED.test(url)) return route.fallback();
    if (REAL_BACKEND.test(url)) leaks.push(url.slice(0, 120));
    if (process.env.SHOW_BLOCKED) console.error('blocked', url.slice(0, 220));
    return route.abort();
  });
}

async function launch() {
  const browser = await engine.launch();
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    await guard(context);
    return context;
  };
  browser.newPage = async (options) => (await browser.newContext(options)).newPage();
  return browser;
}

module.exports = { launch, leaks };
