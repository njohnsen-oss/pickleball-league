// Phase 18l: the empty-state court (no brackets / no teams yet) stays still
// while the ball rallies over the net; with reduced motion nothing moves.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

async function open(browser, reduced) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await routeFakeBackend(ctx);
  const page = await ctx.newPage();
  await page.goto(B + 'brackets.html');
  await page.waitForSelector('.team-empty');
  return { ctx, page };
}
// The ball's place (translate x, y) at a moment of the 2.4 s rally.
const ballAt = (page, ms) => page.evaluate((t) => {
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; }
  const m = new DOMMatrix(getComputedStyle(document.querySelector('.team-empty'), '::after').transform);
  return [Math.round(m.e), Math.round(m.f)];
}, ms);

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  {
    const { ctx, page } = await open(browser, false);
    page.on('pageerror', (e) => errors.push(e.message));
    const st = await page.evaluate(() => {
      const el = document.querySelector('.team-empty');
      const b = getComputedStyle(el, '::before'); const a = getComputedStyle(el, '::after');
      return { courtAnim: b.animationName, courtTransform: b.transform, courtImg: b.backgroundImage, ballAnim: a.animationName, ballImg: a.backgroundImage };
    });
    check(R, 'the court never moves', st.courtTransform === 'none' && st.courtAnim === 'pb-court-ball-shadow', st);
    check(R, 'the court is drawn without its own ball', /iso-court-only\.svg/.test(st.courtImg), st.courtImg);
    check(R, 'the ball is its own picture and moves', /iso-ball\.svg/.test(st.ballImg) && st.ballAnim === 'pb-court-ball', st);
    const start = await ballAt(page, 0);
    const overNet = await ballAt(page, 600);
    const farSide = await ballAt(page, 1200);
    const back = await ballAt(page, 2399);
    check(R, 'starts on the near side', start[0] > 80, start);
    check(R, 'flies up over the net', overNet[1] < start[1] - 10, overNet);
    check(R, 'lands on the far side', farSide[0] < start[0] - 30 && farSide[1] > start[1] + 15, farSide);
    check(R, 'comes back to where it started', Math.abs(back[0] - start[0]) <= 2 && Math.abs(back[1] - start[1]) <= 2, back);
    await ctx.close();
  }
  {
    const { ctx, page } = await open(browser, true);
    const st = await page.evaluate(() => {
      const el = document.querySelector('.team-empty');
      return { a: getComputedStyle(el, '::after').animationName, b: getComputedStyle(el, '::before').animationName, x: new DOMMatrix(getComputedStyle(el, '::after').transform).e };
    });
    check(R, 'reduced motion: nothing moves, ball rests on the court', st.a === 'none' && st.b === 'none' && st.x > 80, st);
    await ctx.close();
  }
  await browser.close();
  report('court-ball', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
