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
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SHOTS } from './shots.js';
import { CAPTURE_ENV } from './env.mjs';

const BASE = {
  dashboard: CAPTURE_ENV.CAPTURE_DASHBOARD,
  pwa: CAPTURE_ENV.CAPTURE_PWA,
  fleet: CAPTURE_ENV.CAPTURE_FLEET,
};
const RAW = new URL('raw/', import.meta.url).pathname;
const CAPTURE_REPO = '/Users/dashdub/Documents/SaaS/rb-capture';

/**
 * Guest-facing routes carry ids and the rider app wants credentials, and both
 * belong to the local tenant rather than to the shot. Keeping them as
 * placeholders is what lets shots.js stay pure data — `lib/shots.test.js`
 * imports it, and importing it must not require a .env.capture to exist.
 */
function resolve(text) {
  return text
    .replaceAll('{rid}', CAPTURE_ENV.CAPTURE_RESTAURANT_ID)
    .replaceAll('{table}', CAPTURE_ENV.CAPTURE_TABLE_TOKEN)
    .replaceAll('{riderPhone}', CAPTURE_ENV.CAPTURE_RIDER_PHONE)
    .replaceAll('{riderPassword}', CAPTURE_ENV.CAPTURE_RIDER_PASSWORD);
}

/** 'text:Foo' | 'placeholder:Foo' | 'role:button/Foo' -> a Playwright locator */
function locate(page, spec) {
  const i = spec.indexOf(':');
  const kind = spec.slice(0, i);
  const value = spec.slice(i + 1);
  if (kind === 'text') return page.getByText(value, { exact: false }).first();
  if (kind === 'placeholder') return page.getByPlaceholder(value).first();
  // Exact, because the kiosk labels a dish card "Add Pancakes, ₹220" and its
  // plus button "Add Pancakes" — a substring match would open the sheet when
  // the shot means to drop the dish straight into the cart.
  if (kind === 'label') return page.getByLabel(value, { exact: true }).first();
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

/**
 * `npm run capture -- guest kiosk` re-takes those sequences;
 * `npm run capture -- kds/03-rail` re-takes one shot.
 *
 * Sequences dirty the tenant they photograph — the floor run punches and
 * settles an order on Spot 4 — so re-taking everything to fix one sequence
 * means resetting and re-warming state that was already right. Existing raw
 * captures and hotspots for whatever is left out are kept.
 *
 * Single-shot selection exists because some frames need a tenant setting the
 * others cannot tolerate: the KDS rail view only renders with
 * `settings.kitchen.railModeEnabled` on, and that same flag hides the cafe
 * board the neighbouring shots are of. Two runs, one flag flip between them.
 */
const only = process.argv.slice(2);
const selected = only.length
  ? SHOTS.filter((s) => only.includes(s.id.split('/')[0]) || only.includes(s.id))
  : SHOTS;
if (selected.length === 0) {
  console.error(`capture: no shots match ${only.join(', ')}`);
  process.exit(1);
}

const browser = await chromium.launch();
const hotspotsPath = join(RAW, 'hotspots.json');
const hotspots = existsSync(hotspotsPath) ? JSON.parse(readFileSync(hotspotsPath, 'utf8')) : {};
let storageState;

// One login, replayed into every later context.
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
  const page = await ctx.newPage();
  await login(page);
  storageState = await ctx.storageState();
  await ctx.close();
}

let carry = null;

for (const [index, shot] of selected.entries()) {
  // A guest journey is one person on one phone. Reloading it into a fresh
  // context makes the app treat the second frame as a second device — the
  // table already has a session, so it offers to join it instead of showing
  // the menu. `continues` keeps the previous shot's page and runs only this
  // step's actions on it.
  //
  // Which is why the two shapes wait at different moments: a fresh shot waits
  // for its route to load and then acts, while a continuing shot acts first
  // and waits for the screen its actions summoned.
  const ctx = shot.continues && carry
    ? carry.ctx
    : await browser.newContext({ viewport: shot.viewport, deviceScaleFactor: shot.dpr, storageState });
  const page = shot.continues && carry ? carry.page : await ctx.newPage();

  if (!shot.continues || !carry) {
    await page.goto(`${BASE[shot.app]}${resolve(shot.route)}`);
    await locate(page, shot.waitFor).waitFor({ state: 'visible', timeout: 30000 });
  }

  for (const action of shot.actions) {
    try {
      if (action.type === 'navigate') {
        await page.goto(`${BASE[shot.app]}${resolve(action.target)}`);
        continue;
      }
      const target = locate(page, action.target);
      if (action.type === 'click') await target.click({ timeout: 8000 });
      if (action.type === 'fill') await target.fill(resolve(action.value));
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

  if (shot.continues && carry) {
    await locate(page, shot.waitFor).waitFor({ state: 'visible', timeout: 30000 });
  }

  // Clicking menu tiles scrolls the grid, so the clip would start mid-header.
  // Reset both the window and any inner scroller before the shutter.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll('*')) {
      if (el.scrollTop > 0) el.scrollTop = 0;
    }
  });

  // Some frames live below the fold on a long page. Declaring the anchor —
  // rather than a pixel offset — survives the page growing a card.
  //
  // Backed off by `scrollPad` (default 24px): `block: 'start'` puts the
  // anchor's top edge flush against the viewport's, which shaves the ascenders
  // off a heading and leaves its card looking cropped rather than framed.
  //
  // Done twice, with the settle wait in between. A dashboard route paints its
  // shell, then swaps in charts and tables when the fetch lands, and the reflow
  // discards the scroll — one analytics capture came back at the top of the
  // page having definitely scrolled. Scrolling is idempotent, so the second
  // pass costs nothing on a page that stayed put and fixes the one that did not.
  // One instant scroll, not scrollIntoView followed by a nudge. The dashboard
  // sets `scroll-behavior: smooth`, so scrollIntoView starts an *animation* —
  // a second scroll call issued before it finishes cancels it, and since the
  // animation had not moved yet, the nudge ran from 0 and landed on 0. That is
  // what made three analytics frames come back identically at the top of the
  // page. Computing the target and jumping to it takes one call and no timing
  // assumption at all.
  const applyScroll = async () => {
    if (!shot.scrollTo) return 0;
    await locate(page, shot.scrollTo).evaluate(
      (el, pad) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - pad, behavior: 'instant' }),
      shot.scrollPad ?? 24,
    );
    return page.evaluate(() => Math.round(window.scrollY));
  };

  await applyScroll();

  // Let the last interaction's transitions settle before the shutter.
  await page.waitForTimeout(1000);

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
  // Scroll again immediately before the shutter, and keep at it until the page
  // stops undoing it. The dashboard resets scroll to 0 asynchronously after a
  // route's data lands — scrolling once and then waiting produced three
  // analytics frames that were all identically at the top of the page despite
  // scrollIntoView having reported a 585px scroll. So: scroll, check it stuck,
  // and shoot in the same beat.
  if (shot.scrollTo) {
    let y = 0;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      y = await applyScroll();
      await page.waitForTimeout(250);
      const settled = await page.evaluate(() => Math.round(window.scrollY));
      if (settled > 0 && Math.abs(settled - y) < 4) break;
      y = settled;
    }
    if (y === 0) throw new Error(`${shot.id}: scrollTo "${shot.scrollTo}" would not stick — the page keeps resetting to the top`);
  }
  await page.screenshot({ path: out, clip: shot.clip });
  console.log(`captured ${shot.id}${hotspots[shot.id] ? ` (tap ${hotspots[shot.id].x}, ${hotspots[shot.id].y})` : ''}`);

  if (selected[index + 1]?.continues) {
    carry = { ctx, page };
  } else {
    carry = null;
    await ctx.close();
  }
}

writeFileSync(hotspotsPath, `${JSON.stringify(hotspots, null, 2)}\n`);

await browser.close();

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: CAPTURE_REPO }).toString().trim();
writeFileSync(join(RAW, 'sha.txt'), sha);
console.log(`\ncaptured ${selected.length} shots from ${sha.slice(0, 8)}`);
