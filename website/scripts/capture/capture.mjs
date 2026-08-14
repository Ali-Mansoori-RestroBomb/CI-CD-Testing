/**
 * Drives the real apps and writes raw PNGs, one per declared shot.
 *
 * Runs against the local capture stack described in README.md — never
 * against production. Output is raw and gitignored; process.mjs turns it
 * into the committed WebP frames.
 *
 * Each shot re-navigates from a fresh context rather than continuing the
 * previous shot's state, so one shot's leftovers cannot silently poison
 * the next. The login runs once and is replayed as storage state.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SHOTS } from './shots.js';
import { CAPTURE_ENV } from './env.mjs';

const BASE = {
  dashboard: CAPTURE_ENV.CAPTURE_DASHBOARD,
  pwa: CAPTURE_ENV.CAPTURE_PWA,
};
const RAW = new URL('raw/', import.meta.url).pathname;
const CAPTURE_REPO = '/Users/dashdub/Documents/SaaS/rb-capture';

/** 'text:Foo' | 'placeholder:Foo' | 'role:button/Foo' -> a Playwright locator */
function locate(page, spec) {
  const i = spec.indexOf(':');
  const kind = spec.slice(0, i);
  const value = spec.slice(i + 1);
  if (kind === 'text') return page.getByText(value, { exact: false }).first();
  if (kind === 'placeholder') return page.getByPlaceholder(value).first();
  if (kind === 'role') {
    const [role, name] = value.split('/');
    return page.getByRole(role, { name }).first();
  }
  throw new Error(`unknown selector kind in "${spec}"`);
}

async function login(page) {
  await page.goto(`${BASE.dashboard}/login`);
  await page.locator('input[name="identity"]').first().fill(CAPTURE_ENV.CAPTURE_OWNER_EMAIL);
  await page.locator('input[type="password"]').first().fill(CAPTURE_ENV.CAPTURE_OWNER_PASSWORD);
  await page.getByRole('button', { name: /log ?in/i }).first().click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30000 });
}

const browser = await chromium.launch();
const hotspots = {};
let storageState;

// One login, replayed into every later context.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
  const page = await ctx.newPage();
  await login(page);
  storageState = await ctx.storageState();
  await ctx.close();
}

for (const shot of SHOTS) {
  const ctx = await browser.newContext({
    viewport: shot.viewport,
    deviceScaleFactor: shot.dpr,
    storageState,
  });
  const page = await ctx.newPage();

  await page.goto(`${BASE[shot.app]}${shot.route}`);
  await locate(page, shot.waitFor).waitFor({ state: 'visible', timeout: 30000 });

  for (const action of shot.actions) {
    try {
      if (action.type === 'navigate') {
        await page.goto(`${BASE[shot.app]}${action.target}`);
        continue;
      }
      const target = locate(page, action.target);
      if (action.type === 'click') await target.click({ timeout: 8000 });
      if (action.type === 'fill') await target.fill(action.value);
      if (action.type === 'wait') await target.waitFor({ state: 'visible', timeout: 20000 });
    } catch (err) {
      // `optional` covers prompts that only appear in some states — the
      // cash-register nag is gone once the drawer is open. Anything else
      // failing means the shot no longer matches the app, and a screenshot
      // of the wrong state is worse than no screenshot.
      if (action.optional) continue;
      throw new Error(`${shot.id}: action ${action.type} on "${action.target}" failed — ${err.message.split('\n')[0]}`);
    }
  }

  // Clicking menu tiles scrolls the grid, so the clip would start mid-header.
  // Reset both the window and any inner scroller before the shutter.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll('*')) {
      if (el.scrollTop > 0) el.scrollTop = 0;
    }
  });

  // Let the last interaction's transitions settle before the shutter.
  await page.waitForTimeout(600);

  // Measure the control the next step taps, as a fraction of the clip, so the
  // tap indicator follows the app's real layout instead of a stale constant.
  if (shot.hotspotFrom) {
    const box = await locate(page, shot.hotspotFrom).boundingBox();
    if (!box) throw new Error(`${shot.id}: hotspotFrom "${shot.hotspotFrom}" is not visible`);
    hotspots[shot.id] = {
      x: Number((((box.x + box.width / 2) - shot.clip.x) / shot.clip.width).toFixed(4)),
      y: Number((((box.y + box.height / 2) - shot.clip.y) / shot.clip.height).toFixed(4)),
    };
  }

  const out = join(RAW, `${shot.id}.png`);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, clip: shot.clip });
  console.log(`captured ${shot.id}${hotspots[shot.id] ? ` (tap ${hotspots[shot.id].x}, ${hotspots[shot.id].y})` : ''}`);
  await ctx.close();
}

writeFileSync(join(RAW, 'hotspots.json'), `${JSON.stringify(hotspots, null, 2)}\n`);

await browser.close();

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: CAPTURE_REPO }).toString().trim();
writeFileSync(join(RAW, 'sha.txt'), sha);
console.log(`\ncaptured ${SHOTS.length} shots from ${sha.slice(0, 8)}`);
