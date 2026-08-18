/**
 * Logs into the capture stack and reports what a route actually renders —
 * headings, buttons, placeholders — so shots.js can be written against the
 * app's real anchors instead of guessed ones.
 *
 * Usage: node scripts/capture/explore.mjs /qsr-pos
 */
import { chromium } from 'playwright';
import { CAPTURE_ENV } from './env.mjs';

const route = process.argv[2] || '/dashboard';
const { CAPTURE_DASHBOARD: DASH, CAPTURE_OWNER_EMAIL: EMAIL, CAPTURE_OWNER_PASSWORD: PASSWORD } = CAPTURE_ENV;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('  [console error]', m.text().slice(0, 160)); });

await page.goto(`${DASH}/login`);
await page.waitForLoadState('networkidle');

const inputs = await page.locator('input').all();
for (const [i, el] of inputs.entries()) {
  console.log(`login input ${i}: type=${await el.getAttribute('type')} placeholder=${await el.getAttribute('placeholder')} name=${await el.getAttribute('name')}`);
}
const buttons = await page.getByRole('button').allInnerTexts();
console.log('login buttons:', JSON.stringify(buttons));

await page.locator('input[name="identity"]').first().fill(EMAIL);
await page.locator('input[type="password"]').first().fill(PASSWORD);
await page.getByRole('button', { name: /log ?in|sign ?in/i }).first().click();
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30000 }).catch(() => {});
console.log('after login, at:', page.url());

await page.goto(`${DASH}${route}`);
await page.waitForLoadState('networkidle');
// The cash-register nag blocks the whole view on any operational route.
await page.getByRole('button', { name: 'Not now' }).click({ timeout: 4000 }).catch(() => {});
await page.waitForTimeout(1500);
console.log('\n=== route:', page.url());
console.log('title:', await page.title());

const headings = await page.locator('h1, h2, h3').allInnerTexts();
console.log('headings:', JSON.stringify(headings.slice(0, 20)));

const placeholders = await page.locator('[placeholder]').evaluateAll((els) => els.map((e) => e.getAttribute('placeholder')));
console.log('placeholders:', JSON.stringify(placeholders.slice(0, 20)));

const btns = await page.getByRole('button').allInnerTexts();
console.log('buttons:', JSON.stringify(btns.filter(Boolean).slice(0, 30)));

const labels = await page.locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
console.log('aria-labels:', JSON.stringify([...new Set(labels)].slice(0, 25)));

// Every non-word character becomes a dash, `?` and `=` included: a route with
// a query string produced "explore-inventory?home=true.png", and Playwright
// reads the extension off the end of the path to pick an encoder.
const fileSafe = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
await page.screenshot({ path: new URL(`explore-${fileSafe}.png`, import.meta.url).pathname, fullPage: false });
console.log('screenshot written next to this script');

await browser.close();
