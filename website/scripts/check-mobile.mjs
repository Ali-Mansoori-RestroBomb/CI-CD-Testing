/**
 * Fails if the page is wider than the phone it is being read on.
 *
 * Usage: npm run check:mobile [url]   (defaults to http://localhost:3000/)
 *
 * Why this exists as its own script rather than an eyeball check: the bug it
 * catches is invisible. A grid item's default `min-width` is `auto` — its
 * content's min-content width — so one `min-w-[520px]` table inside a grid
 * pushed the whole document to 536px on a 390px screen. Chrome then
 * shrink-to-fits, which renders the entire design zoomed out, and the symptom
 * reads as "the fonts look small on mobile" rather than as an overflow.
 *
 * It also means the naive check is useless: under mobile emulation
 * `window.innerWidth` grows to match the overflow, so `scrollWidth ===
 * innerWidth` reports a clean bill of health on a broken page. This measures
 * against the declared viewport width instead, and ignores anything an
 * ancestor clips — decorative orbs and the logo marquee are deliberately
 * wider than the screen and cost nothing.
 */
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:3000/';
const WIDTHS = [360, 390, 430];

const browser = await chromium.launch();
let failed = false;

for (const width of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });

  // Walk the page so lazily-mounted sections are in the DOM before measuring.
  const height = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < height; y += 700) {
    await page.evaluate((n) => window.scrollTo(0, n), y);
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(600);

  const { scrollWidth, offenders } = await page.evaluate((limit) => {
    const clipped = (el) => {
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      }
      return false;
    };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= limit + 1 || clipped(el)) continue;
      out.push(`${el.tagName}.${(el.className || '').toString().split(' ').slice(0, 3).join('.')} → ${Math.round(r.right)}px`);
    }
    return { scrollWidth: document.documentElement.scrollWidth, offenders: [...new Set(out)].slice(0, 6) };
  }, width);

  if (scrollWidth > width + 1) {
    failed = true;
    console.error(`${width}px: document is ${scrollWidth}px wide`);
    for (const o of offenders) console.error(`   ${o}`);
  } else {
    console.log(`${width}px: fits`);
  }
  await ctx.close();
}

await browser.close();
if (failed) {
  console.error('\nA phone should never scroll sideways. Give the grid or flex child `min-w-0`,');
  console.error('or put the wide thing in its own `overflow-x-auto` container.');
  process.exit(1);
}
