# Real-Frame Capture Pipeline (Plan A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a committed, one-command pipeline that captures real screenshots of the running RestroBomb apps, processes them into budget-enforced WebP frames, and renders them as CSS-animated sequences on the marketing homepage — proven end to end by shipping the first sequence section.

**Architecture:** A `main` worktree runs the real product against local Mongo with synthetic seeded data. A Playwright script drives declared routes and writes raw PNGs; a sharp script crops, resizes, encodes to WebP and hard-fails over 60 KB. Frames land in `public/frames/` with a manifest recording the `main` SHA they came from. A `FrameSequence` component cross-fades them with the step logic extracted into a pure, testable module.

**Tech Stack:** Next.js 16 (App Router), React 19, Tailwind v4, Playwright, sharp, node:test.

**Spec:** `docs/superpowers/specs/2026-08-14-website-homepage-real-frames-design.md`

## Global Constraints

- **No invented UI.** Every product visual on the page is a capture of the running app. If a capability can't be captured, it gets no visual.
- **No invented numbers.** Every figure traces to `stats.json`, `server/src/config/plans.js`, or a cited external source.
- **Frames are never recoloured, inverted, or tinted.** A darkened screenshot is no longer a screenshot of the product.
- **Sample data is labelled** in any section built from the seeded tenant, matching the escalator's existing "Sample day · Sip & Kush" treatment.
- **≤ 60 KB per frame**, enforced by `process.mjs` failing — not warning.
- **≤ 900 KB** total image weight for the homepage.
- **Captures come from `main` only.** The website branch is 568 commits behind and would photograph an old product.
- **No production secrets.** Capture env files use local Mongo and generated keys, are gitignored, and are never committed.
- **No `overflow-hidden` on `<main>`.** Any ancestor with non-visible overflow becomes the sticky nav's containing scroller and the header stops pinning. Clip on the child that overflows.
- **Tailwind v4:** `@theme` compiles into `@layer theme`, and unlayered CSS beats layered CSS regardless of source order. Never add an unlayered `:root { --token: ... }` that shadows a `@theme` token.
- **Class-naming:** prefix new global classes `rb-` and never reuse a name across a decorative element and an interactive one. Wave 1 shipped giant oval CTAs because `.sp-b1` was both an orb and a button.
- **Every `next/image` carries explicit `width`/`height`.** Zero CLS from frames is a budget item, not an aspiration.

---

### Task 1: Capture environment and preflight

Stands up the real product locally and gives every later task a single command that proves the environment is ready. Nothing downstream can be built or debugged without this, and a half-configured stack produces frames that look fine and are wrong.

**Files:**
- Create: `website/scripts/capture/README.md`
- Create: `website/scripts/capture/preflight.mjs`
- Modify: `website/package.json` (add `capture:preflight` script)

**Interfaces:**
- Consumes: nothing.
- Produces: a running dashboard on `http://localhost:5173`, API on `http://localhost:5000`, customer PWA on `http://localhost:5174`, and a seeded tenant whose owner credentials are `capture@restrobomb.local` / `capture1234`. Later tasks read `CAPTURE_RESTAURANT_ID` from `website/scripts/capture/.env.capture`.

- [ ] **Step 1: Create the capture worktree at `main`**

The website worktree is 568 commits behind. Capture must run against `main`.

```bash
cd /Users/dashdub/Documents/SaaS/website
git worktree add /Users/dashdub/Documents/SaaS/rb-capture main
```

- [ ] **Step 2: Write local env files**

Generate real keys — `PAYMENT_ENCRYPTION_KEY` must be exactly 64 hex chars or the server refuses to boot.

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture
JWT=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
PEK=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
cat > server/.env <<EOF
MONGODB_URI=mongodb://127.0.0.1:27017/restrobomb_capture
JWT_SECRET=$JWT
PAYMENT_ENCRYPTION_KEY=$PEK
PORT=5000
CLIENT_URL=http://localhost:5173
PWA_URL=http://localhost:5174
SUPERADMIN_USERNAME=capture-admin
SUPERADMIN_PASSWORD=capture-admin-pw
EOF
cat > client/.env <<EOF
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_SOCKET_URL=http://localhost:5000
VITE_CUSTOMER_PWA_URL=http://localhost:5174
EOF
cat > customer-pwa/.env <<EOF
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_SOCKET_URL=http://localhost:5000
EOF
```

The database name is `restrobomb_capture` — deliberately neither a live store nor `restrobomb_test`, so capture work can never touch either.

- [ ] **Step 3: Install and start the stack**

Three terminals, or three background processes:

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture/server && npm install && npm run dev
cd /Users/dashdub/Documents/SaaS/rb-capture/client && npm install && npm run dev
cd /Users/dashdub/Documents/SaaS/rb-capture/customer-pwa && npm install && npm run dev
```

- [ ] **Step 4: Create and seed the capture tenant**

`seedDemoData.js` sets `tier: 'pro'` with every `featureOverrides` flag true, which is what makes all the surfaces we need reachable. It needs a restaurant to target first.

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture/server
node src/scripts/seedAdmin.js

curl -s -X POST http://localhost:5000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"restaurantName":"The Corner Cafe","ownerName":"Capture Owner","email":"capture@restrobomb.local","password":"capture1234","phone":"9999900000"}'
```

Record the returned restaurant id, then:

```bash
CAFE_NAME="The Corner Cafe" node src/scripts/seedCafeMenu.js
RESTAURANT_ID=<id from register> node src/scripts/seedDemoData.js
```

Write the id where later tasks can read it:

```bash
cd /Users/dashdub/Documents/SaaS/website/website
mkdir -p scripts/capture
echo "CAPTURE_RESTAURANT_ID=<id>" > scripts/capture/.env.capture
echo "scripts/capture/.env.capture" >> .gitignore
echo "scripts/capture/raw/" >> .gitignore
```

- [ ] **Step 5: Write the preflight check**

Create `website/scripts/capture/preflight.mjs`:

```js
/**
 * Fails loudly, and specifically, when the capture environment isn't ready.
 *
 * Every later capture step assumes a running stack and a seeded tenant. A
 * half-configured environment does not error — it produces screenshots of
 * empty states that look plausible and are wrong. So this asserts the
 * substance (menu items exist, orders exist), not just that ports answer.
 */
import { readFileSync } from 'node:fs';

const API = 'http://localhost:5000/api/v1';
const DASHBOARD = 'http://localhost:5173';

const env = Object.fromEntries(
  readFileSync(new URL('.env.capture', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map((l) => l.split('='))
);
const rid = env.CAPTURE_RESTAURANT_ID;

const fail = (msg) => { console.error(`preflight: ${msg}`); process.exit(1); };

if (!rid) fail('CAPTURE_RESTAURANT_ID missing from scripts/capture/.env.capture');

const dash = await fetch(DASHBOARD).catch(() => null);
if (!dash?.ok) fail(`dashboard not responding at ${DASHBOARD} — is the client dev server up in rb-capture?`);

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'capture@restrobomb.local', password: 'capture1234' }),
}).catch(() => null);
if (!login?.ok) fail('cannot log in as capture@restrobomb.local — run the seed steps in README.md');
const { token } = await login.json();

const auth = { headers: { Authorization: `Bearer ${token}` } };
const menu = await (await fetch(`${API}/restaurants/${rid}/menu/items`, auth)).json();
const items = Array.isArray(menu) ? menu : menu.items || [];
if (items.length < 20) fail(`only ${items.length} menu items — run seedCafeMenu.js`);

const orders = await (await fetch(`${API}/restaurants/${rid}/orders?limit=1`, auth)).json();
const list = Array.isArray(orders) ? orders : orders.orders || [];
if (list.length === 0) fail('no orders — run seedDemoData.js');

console.log(`preflight OK — ${items.length} menu items, orders present, restaurant ${rid}`);
```

- [ ] **Step 6: Add the script entry**

In `website/package.json`, add to `scripts`:

```json
"capture:preflight": "node scripts/capture/preflight.mjs"
```

- [ ] **Step 7: Run preflight**

Run: `cd website && npm run capture:preflight`
Expected: `preflight OK — 40+ menu items, orders present, restaurant <id>`

If it fails, the message names the exact missing step. Fix that step and re-run; do not proceed with a failing preflight.

- [ ] **Step 8: Write the runbook**

Create `website/scripts/capture/README.md` documenting steps 1–4 verbatim as a reproducible sequence, plus a "Troubleshooting" section covering: mongod not running (`brew services start mongodb-community`), port 5000 already taken by another RestroBomb session, and `PAYMENT_ENCRYPTION_KEY must be 64 hex chars`.

- [ ] **Step 9: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/scripts/capture/README.md website/scripts/capture/preflight.mjs website/package.json website/.gitignore
git commit -m "build(website): capture environment preflight and runbook"
```

---

### Task 2: Shot manifest and capture script

Declares each frame as data and drives Playwright from it. Splitting the declaration from the driver is what lets later sections add frames without touching capture logic.

**Files:**
- Create: `website/scripts/capture/shots.js`
- Create: `website/scripts/capture/capture.mjs`
- Create: `website/lib/shots.test.js`
- Modify: `website/package.json` (add `playwright` devDependency and `capture` script)

**Interfaces:**
- Consumes: the running stack and `CAPTURE_RESTAURANT_ID` from Task 1.
- Produces: `SHOTS` — an array of `{ id, app, route, viewport: {width,height}, dpr, waitFor, actions, clip, width, alt, caption }`. `id` is `<sequence>/<NN-step>`. Raw PNGs land at `website/scripts/capture/raw/<id>.png`.

- [ ] **Step 1: Write the failing manifest test**

Create `website/lib/shots.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOTS } from '../scripts/capture/shots.js';

const APPS = ['dashboard', 'pwa', 'fleet'];

test('every shot is completely specified', () => {
  assert.ok(SHOTS.length > 0, 'no shots declared');
  for (const s of SHOTS) {
    assert.match(s.id, /^[a-z-]+\/\d{2}-[a-z-]+$/, `bad id: ${s.id}`);
    assert.ok(APPS.includes(s.app), `${s.id} has unknown app ${s.app}`);
    assert.ok(s.route?.startsWith('/'), `${s.id} route must be a path`);
    assert.ok(s.viewport?.width > 0 && s.viewport?.height > 0, `${s.id} needs a viewport`);
    assert.ok(s.dpr >= 1, `${s.id} needs a device scale factor`);
    assert.ok(s.waitFor, `${s.id} needs a deterministic wait anchor`);
    assert.ok(s.width > 0, `${s.id} needs a delivered width`);
    assert.ok(s.alt, `${s.id} needs alt text`);
    assert.ok(s.caption, `${s.id} needs a caption`);
  }
});

test('shot ids are unique', () => {
  const ids = SHOTS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('no shot waits on a fixed sleep', () => {
  for (const s of SHOTS) {
    assert.notEqual(typeof s.waitFor, 'number', `${s.id} waits on a timeout, not a selector`);
  }
});

test('alt text never leaks an email address', () => {
  for (const s of SHOTS) {
    assert.doesNotMatch(s.alt, /@/, `${s.id} alt text contains an @ — possible PII`);
    assert.doesNotMatch(s.caption, /@/, `${s.id} caption contains an @ — possible PII`);
  }
});
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `cd website && node --test lib/shots.test.js`
Expected: FAIL — cannot resolve `../scripts/capture/shots.js`

- [ ] **Step 3: Write the shot manifest**

Create `website/scripts/capture/shots.js`. These four frames are the counter flow — the sequence Task 5 ships. Selectors are the app's real, stable anchors (`aria-label="Order mode"`, the `Search menu items…` placeholder, and the `Subtotal` total row), chosen over CSS classes because Tailwind classes churn.

```js
/**
 * Every frame the homepage renders, declared as data.
 *
 * Anchors are roles/placeholders/text rather than CSS classes: the app is
 * Tailwind, so class strings change with every restyle while an aria-label
 * or a placeholder is part of the app's contract with its users.
 *
 * `clip` is in CSS pixels of the declared viewport, before DPR. `width` is
 * the width the frame is finally delivered at.
 *
 * Every frame in a sequence MUST share a clip size and delivered width.
 * FrameSequence stacks them absolutely and cross-fades; mixed aspect
 * ratios would make the container jump on every step.
 */
export const SHOTS = [
  {
    id: 'counter/01-punch',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'placeholder:Search menu items…',
    actions: [
      { type: 'click', target: 'text:Cappuccino' },
      { type: 'click', target: 'text:Iced Americano' },
    ],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Fast POS counter screen with two drinks added to the cart',
    caption: 'Punch the order — two taps, no menu hunting',
  },
  {
    id: 'counter/02-cart',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Subtotal',
    actions: [
      { type: 'click', target: 'text:Cappuccino' },
      { type: 'click', target: 'text:Iced Americano' },
      { type: 'click', target: 'text:Croissant' },
    ],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Counter screen with three items in the cart, subtotal and total showing',
    caption: 'The cart totals as you go',
  },
  {
    id: 'counter/03-pay',
    app: 'dashboard',
    route: '/qsr-pos',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Total',
    actions: [
      { type: 'click', target: 'text:Cappuccino' },
      { type: 'click', target: 'text:Iced Americano' },
      { type: 'click', target: 'text:Croissant' },
      { type: 'click', target: 'text:Pay' },
    ],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Payment step offering cash, UPI and card, including a split option',
    caption: 'Cash, UPI, card — or split across two',
  },
  {
    id: 'counter/04-done',
    app: 'dashboard',
    route: '/orders',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Orders',
    actions: [],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Orders list with the newly placed counter order at the top',
    caption: 'Order lands in the register, bill printed',
  },
];
```

- [ ] **Step 4: Run the test to confirm it passes**

Run: `cd website && node --test lib/shots.test.js`
Expected: PASS, 4 tests

- [ ] **Step 5: Add the Playwright dependency**

```bash
cd website && npm install --save-dev playwright && npx playwright install chromium
```

- [ ] **Step 6: Write the capture driver**

Create `website/scripts/capture/capture.mjs`:

```js
/**
 * Drives the real apps and writes raw PNGs, one per declared shot.
 *
 * Runs against the capture stack from scripts/capture/README.md — never
 * against production. Output is raw and gitignored; process.mjs turns it
 * into the committed WebP frames.
 *
 * Each shot re-navigates from scratch rather than continuing the previous
 * shot's state, so a failure in one shot cannot silently corrupt the next.
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';
import { SHOTS } from './shots.js';

const BASE = { dashboard: 'http://localhost:5173', pwa: 'http://localhost:5174', fleet: 'http://localhost:5175' };
const RAW = new URL('raw/', import.meta.url).pathname;
const CAPTURE_REPO = '/Users/dashdub/Documents/SaaS/rb-capture';

const env = Object.fromEntries(
  readFileSync(new URL('.env.capture', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map((l) => l.split('='))
);

/** 'text:Foo' | 'placeholder:Foo' | 'role:button/Foo' -> a Playwright locator */
function locate(page, spec) {
  const [kind, ...rest] = spec.split(':');
  const value = rest.join(':');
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
  await page.getByPlaceholder(/email/i).fill('capture@restrobomb.local');
  await page.getByPlaceholder(/password/i).fill('capture1234');
  await page.getByRole('button', { name: /log ?in|sign ?in/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30000 });
}

const browser = await chromium.launch();
let loggedIn = null;

for (const shot of SHOTS) {
  const ctx = await browser.newContext({
    viewport: shot.viewport,
    deviceScaleFactor: shot.dpr,
    storageState: loggedIn ?? undefined,
  });
  const page = await ctx.newPage();

  if (shot.app === 'dashboard' && !loggedIn) {
    await login(page);
    loggedIn = await ctx.storageState();
  }

  await page.goto(`${BASE[shot.app]}${shot.route}`);
  await locate(page, shot.waitFor).waitFor({ state: 'visible', timeout: 30000 });

  for (const action of shot.actions) {
    if (action.type === 'click') await locate(page, action.target).click();
    if (action.type === 'fill') await locate(page, action.target).fill(action.value);
    await locate(page, shot.waitFor).waitFor({ state: 'visible' });
  }

  const out = join(RAW, `${shot.id}.png`);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, clip: shot.clip });
  console.log(`captured ${shot.id}`);
  await ctx.close();
}

await browser.close();

const sha = execSync('git rev-parse HEAD', { cwd: CAPTURE_REPO }).toString().trim();
writeFileSync(join(RAW, 'sha.txt'), sha);
console.log(`captured ${SHOTS.length} shots from main@${sha.slice(0, 8)}`);
```

- [ ] **Step 7: Add the script entry**

In `website/package.json` `scripts`:

```json
"capture": "node scripts/capture/capture.mjs"
```

- [ ] **Step 8: Run the capture**

Run: `cd website && npm run capture:preflight && npm run capture`
Expected: four `captured counter/...` lines and `captured 4 shots from main@<sha>`. Open the PNGs in `scripts/capture/raw/counter/` and confirm each shows what its caption claims. **If a frame shows an empty state, an error toast, or a stale-timer badge, fix the seed or the shot — do not proceed with a misleading frame.**

- [ ] **Step 9: Commit**

```bash
git add website/scripts/capture/shots.js website/scripts/capture/capture.mjs website/lib/shots.test.js website/package.json website/package-lock.json
git commit -m "build(website): declare capture shots and drive them with Playwright"
```

---

### Task 3: Frame processing with an enforced budget

Turns raw PNGs into committed WebP frames and makes the weight budget a build failure rather than a good intention.

**Files:**
- Create: `website/scripts/capture/process.mjs`
- Create: `website/lib/frames.test.js`
- Modify: `website/package.json` (add `frames` script)

**Interfaces:**
- Consumes: `SHOTS` from Task 2 and raw PNGs at `scripts/capture/raw/<id>.png`.
- Produces: `website/public/frames/<sequence>/<NN-step>.webp` (committed) and `website/public/frames/manifest.json` shaped `{ capturedFromSha, frames: { "<id>": { src, width, height, bytes, alt, caption } } }`.

- [ ] **Step 1: Write the failing budget test**

Create `website/lib/frames.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'public', 'frames', 'manifest.json');
const MAX_BYTES = 60 * 1024;

test('the frame manifest exists and records its source commit', () => {
  assert.ok(existsSync(manifestPath), 'run `npm run frames` to build public/frames/manifest.json');
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.match(m.capturedFromSha, /^[0-9a-f]{40}$/, 'manifest must record the main SHA it came from');
  assert.ok(Object.keys(m.frames).length > 0, 'manifest declares no frames');
});

test('every manifest frame resolves to a real file within budget', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const [id, f] of Object.entries(m.frames)) {
    const file = join(root, 'public', f.src.replace(/^\//, ''));
    assert.ok(existsSync(file), `${id} points at ${f.src} which does not exist`);
    const bytes = statSync(file).size;
    assert.ok(bytes <= MAX_BYTES, `${id} is ${Math.round(bytes / 1024)}KB, over the 60KB budget`);
    assert.ok(f.width > 0 && f.height > 0, `${id} missing intrinsic dimensions — CLS risk`);
  }
});

test('no frame path or caption leaks an email address', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const [id, f] of Object.entries(m.frames)) {
    assert.doesNotMatch(f.src, /@/, `${id} path contains an @`);
    assert.doesNotMatch(f.caption, /@/, `${id} caption contains an @`);
    assert.doesNotMatch(f.alt, /@/, `${id} alt contains an @`);
  }
});
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `cd website && node --test lib/frames.test.js`
Expected: FAIL — "run `npm run frames` to build public/frames/manifest.json"

- [ ] **Step 3: Write the processor**

Create `website/scripts/capture/process.mjs`:

```js
/**
 * Crops, resizes and encodes raw captures into the committed WebP frames.
 *
 * The 60KB budget is enforced by exiting non-zero, not by warning. A
 * warning in a script nobody reads is the same as no budget: Wave 1's
 * LCP was never measured because nothing forced the issue.
 *
 * Frames are never recoloured or tinted to match the dark page. A
 * darkened screenshot is no longer a screenshot of the product; the
 * DeviceFrame treatment does the visual reconciliation instead.
 */
import sharp from 'sharp';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHOTS } from './shots.js';

const RAW = new URL('raw/', import.meta.url).pathname;
const OUT = new URL('../../public/frames/', import.meta.url).pathname;
const MAX_BYTES = 60 * 1024;

const sha = readFileSync(join(RAW, 'sha.txt'), 'utf8').trim();
const frames = {};
const over = [];

for (const shot of SHOTS) {
  const dest = join(OUT, `${shot.id}.webp`);
  mkdirSync(dirname(dest), { recursive: true });

  const info = await sharp(join(RAW, `${shot.id}.png`))
    .resize({ width: shot.width, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(dest);

  const bytes = statSync(dest).size;
  if (bytes > MAX_BYTES) over.push(`${shot.id}: ${Math.round(bytes / 1024)}KB`);

  frames[shot.id] = {
    src: `/frames/${shot.id}.webp`,
    width: info.width,
    height: info.height,
    bytes,
    alt: shot.alt,
    caption: shot.caption,
  };
  console.log(`${shot.id} — ${info.width}x${info.height}, ${Math.round(bytes / 1024)}KB`);
}

writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify({ capturedFromSha: sha, frames }, null, 2)}\n`);

if (over.length) {
  console.error(`\nover the ${MAX_BYTES / 1024}KB budget:\n  ${over.join('\n  ')}`);
  console.error('lower `width` in shots.js or tighten the clip region, then re-run.');
  process.exit(1);
}

const total = Object.values(frames).reduce((n, f) => n + f.bytes, 0);
console.log(`\n${Object.keys(frames).length} frames, ${Math.round(total / 1024)}KB total, from main@${sha.slice(0, 8)}`);
```

- [ ] **Step 4: Add the script entry**

In `website/package.json` `scripts`:

```json
"frames": "node scripts/capture/process.mjs"
```

- [ ] **Step 5: Run the processor**

Run: `cd website && npm run frames`
Expected: four size lines then a total. If any frame is over budget the script exits non-zero and names it — reduce that shot's `width` or tighten its `clip` in `shots.js`, re-run `npm run capture`, then re-run `npm run frames`.

- [ ] **Step 6: Run the tests**

Run: `cd website && npm test`
Expected: PASS — the existing `advisorCards` tests plus `shots` and `frames`.

Note `npm test` is `node --test lib/*.test.js`, so both new files are picked up automatically.

- [ ] **Step 7: Commit**

```bash
git add website/scripts/capture/process.mjs website/lib/frames.test.js website/public/frames website/package.json
git commit -m "build(website): process captures into budget-enforced WebP frames"
```

---

### Task 4: FrameSequence component

Renders a sequence as a cross-fading set of real frames. The step arithmetic lives in a pure module so it can be tested — the repo has `node --test` over `lib/` and no React test harness, and this task does not add one.

**Files:**
- Create: `website/lib/frameSequence.js`
- Create: `website/lib/frameSequence.test.js`
- Create: `website/components/site/FrameSequence.jsx`

**Interfaces:**
- Consumes: `public/frames/manifest.json` from Task 3.
- Produces: `nextStep(current, total)` and `sequenceFrames(manifest, sequenceId)` from `lib/frameSequence.js`; the default-exported `<FrameSequence sequence="counter" interval={3200} />` component.

- [ ] **Step 1: Write the failing logic test**

Create `website/lib/frameSequence.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { nextStep, sequenceFrames } from './frameSequence.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

test('nextStep advances and wraps', () => {
  assert.equal(nextStep(0, 4), 1);
  assert.equal(nextStep(2, 4), 3);
  assert.equal(nextStep(3, 4), 0);
});

test('nextStep is safe for a single-frame sequence', () => {
  assert.equal(nextStep(0, 1), 0);
});

test('sequenceFrames returns a sequence in declared step order', () => {
  const frames = sequenceFrames(manifest, 'counter');
  assert.ok(frames.length >= 2, 'counter sequence needs at least two frames');
  const steps = frames.map((f) => f.id.split('/')[1]);
  assert.deepEqual(steps, [...steps].sort(), 'frames must be ordered by their NN- prefix');
  for (const f of frames) {
    assert.ok(f.src && f.alt && f.caption, `${f.id} is missing render data`);
    assert.ok(f.width > 0 && f.height > 0, `${f.id} is missing intrinsic dimensions`);
  }
});

test('sequenceFrames returns empty for an unknown sequence', () => {
  assert.deepEqual(sequenceFrames(manifest, 'no-such-sequence'), []);
});

test('every frame in a sequence shares one aspect ratio', () => {
  for (const id of ['counter']) {
    const frames = sequenceFrames(manifest, id);
    const ratios = new Set(frames.map((f) => (f.width / f.height).toFixed(3)));
    assert.equal(ratios.size, 1, `${id} mixes aspect ratios ${[...ratios]} — the container would jump on cross-fade`);
  }
});
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `cd website && node --test lib/frameSequence.test.js`
Expected: FAIL — cannot resolve `./frameSequence.js`

- [ ] **Step 3: Write the pure module**

Create `website/lib/frameSequence.js`:

```js
/**
 * Step arithmetic and manifest reads for FrameSequence, kept out of the
 * component so they can be tested — the site runs `node --test lib/*.test.js`
 * and has no React test harness.
 */

/** Advance one step, wrapping at the end. Safe when total is 1. */
export function nextStep(current, total) {
  if (total <= 1) return 0;
  return (current + 1) % total;
}

/** Frames belonging to one sequence, ordered by their NN- step prefix. */
export function sequenceFrames(manifest, sequenceId) {
  return Object.entries(manifest.frames)
    .filter(([id]) => id.startsWith(`${sequenceId}/`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, frame]) => ({ id, ...frame }));
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run: `cd website && node --test lib/frameSequence.test.js`
Expected: PASS, 4 tests

- [ ] **Step 5: Write the component**

Create `website/components/site/FrameSequence.jsx`:

```jsx
'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import manifest from '../../public/frames/manifest.json';
import { nextStep, sequenceFrames } from '../../lib/frameSequence';

/**
 * Cross-fades real product captures to narrate a flow.
 *
 * Only advances while on screen — an off-screen sequence must not burn CPU
 * on a page that carries several of them. Under prefers-reduced-motion it
 * does not auto-advance at all: the first frame renders statically and the
 * captions render as a visible ordered list, so the narrative is fully
 * readable without motion rather than merely still.
 */
export default function FrameSequence({ sequence, interval = 3200, className = '' }) {
  const frames = sequenceFrames(manifest, sequence);
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [reduced, setReduced] = useState(false);
  const hostRef = useRef(null);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.35 });
    io.observe(host);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced || paused || !onScreen || frames.length < 2) return;
    const t = setInterval(() => setStep((s) => nextStep(s, frames.length)), interval);
    return () => clearInterval(t);
  }, [reduced, paused, onScreen, frames.length, interval]);

  if (frames.length === 0) return null;

  return (
    <div
      ref={hostRef}
      className={`relative ${className}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="relative overflow-hidden rounded-2xl border border-glassline bg-ink shadow-2xl">
        {frames.map((f, i) => (
          <Image
            key={f.id}
            src={f.src}
            alt={f.alt}
            width={f.width}
            height={f.height}
            priority={i === 0 && sequence === 'counter'}
            loading={i === 0 && sequence === 'counter' ? undefined : 'lazy'}
            className={`w-full transition-opacity duration-700 ${i === 0 ? '' : 'absolute inset-0'} ${
              i === step ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ))}
      </div>

      {/* Reduced motion gets the whole narrative as text, not a frozen frame. */}
      <ol className="mt-4 space-y-1 motion-safe:hidden">
        {frames.map((f) => (
          <li key={f.id} className="text-sm text-mid">{f.caption}</li>
        ))}
      </ol>

      <div className="mt-4 flex items-center gap-3 motion-reduce:hidden">
        <p className="flex-1 text-sm text-mid" aria-live="polite">{frames[step].caption}</p>
        <div className="flex gap-1.5">
          {frames.map((f, i) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStep(i)}
              aria-current={i === step ? 'step' : undefined}
              aria-label={`Step ${i + 1}: ${f.caption}`}
              className={`h-1.5 rounded-full transition-all ${i === step ? 'w-6 bg-hi' : 'w-1.5 bg-glassline'}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Verify the build compiles**

Run: `cd website && npm run build`
Expected: build succeeds. The component isn't rendered anywhere yet — this only proves it parses and its imports resolve.

- [ ] **Step 7: Commit**

```bash
git add website/lib/frameSequence.js website/lib/frameSequence.test.js website/components/site/FrameSequence.jsx
git commit -m "feat(website): FrameSequence — CSS-choreographed real product frames"
```

---

### Task 5: Ship the counter sequence on the homepage

The first consumer, which proves the chain end to end: capture → process → budget → render. Section placement follows the spec's section 3; the rest of the re-sequencing is Plan B.

**Files:**
- Modify: `website/app/page.js`
- Modify: `website/data/site.js` (add the section's copy)

**Interfaces:**
- Consumes: `<FrameSequence sequence="counter" />` from Task 4.
- Produces: nothing later tasks depend on.

- [ ] **Step 1: Add the section copy**

In `website/data/site.js`, add to the `SITE` object after `hero`:

```js
  counterFlow: {
    eyebrow: 'One order, end to end',
    title: 'Punched, paid and printed before the next guest reaches the counter.',
    sub: 'Real screens from a running outlet — not a mockup.',
    note: 'Demo data',
  },
```

The `note` satisfies the spec's sample-data labelling rule; it renders next to the section heading exactly as the escalator's "Sample day · Sip & Kush" does.

- [ ] **Step 2: Render the section**

In `website/app/page.js`, add the import alongside the other component imports:

```js
import FrameSequence from '../components/site/FrameSequence';
```

Then insert this section immediately after the `<Marquee />` section and before the `id="features"` section:

```jsx
      <section id="counter-flow" className="relative z-10 scroll-mt-24 py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal>
            <div className="mb-10 flex items-baseline justify-between gap-6">
              <SectionHeading
                eyebrow={SITE.counterFlow.eyebrow}
                title={SITE.counterFlow.title}
                sub={SITE.counterFlow.sub}
              />
              <span className="shrink-0 text-[11.5px] text-low">{SITE.counterFlow.note}</span>
            </div>
          </Reveal>
          <Reveal delay={80}><FrameSequence sequence="counter" /></Reveal>
        </div>
      </section>
```

Do not add `overflow-hidden` to `<main>` or to this section — see Global Constraints.

- [ ] **Step 3: Run the tests**

Run: `cd website && npm test`
Expected: PASS — all suites.

- [ ] **Step 4: Build**

Run: `cd website && npm run build`
Expected: success, no CLS or image-dimension warnings.

- [ ] **Step 5: Verify in the browser**

Run: `cd website && npm run dev`, open `http://localhost:3000`, and confirm:
- the sequence advances roughly every 3.2s and cross-fades cleanly;
- hovering pauses it, and the dots jump to a step;
- tabbing reaches each dot and the caption updates;
- with "Reduce motion" enabled in macOS System Settings → Accessibility → Display, the sequence stops advancing and all four captions render as a list;
- scrolled out of view, it stops advancing (verify with a `console.count` in the interval, then remove it).

- [ ] **Step 6: Commit**

```bash
git add website/app/page.js website/data/site.js
git commit -m "feat(website): counter flow section built from real captured frames"
```

---

### Task 6: The brain-acts sequence

**Prerequisite, and the reason this is last:** brain surfaces are served by the Python service in `sling-agentic-module`, which this machine cannot currently run — there is no `sling-agentic-module/.env` and no working `.venv` (only `.venv.bak`). It needs an `ANTHROPIC_API_KEY` and a Supabase `DATABASE_URL`, neither of which is available in the repo. Without them `brainClient.js` returns `null`, every brain endpoint answers 503, and the panels render error states.

**Do not fake this section.** If the credentials aren't available, stop after Task 5, report it, and carry this task into Plan B. A brain section built from mockups would violate the spec's first rule while sitting directly beneath a headline promising the brain acts.

**Files:**
- Modify: `website/scripts/capture/shots.js` (add the `brain-acts` shots)
- Modify: `website/app/page.js`
- Modify: `website/data/site.js`

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces: nothing later tasks depend on.

- [ ] **Step 1: Start the brain service**

```bash
cd /Users/dashdub/Documents/SaaS/rb-capture/sling-agentic-module
cp .env.example .env   # then fill ANTHROPIC_API_KEY and DATABASE_URL
python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt
uvicorn src.app:app --host 0.0.0.0 --port 8080
```

Add `BRAIN_URL=http://127.0.0.1:8080` to `rb-capture/server/.env` and restart the server.

Note the brain reads its config through pydantic-settings from `.env`, not from `os.environ` — exporting the variables in your shell is not enough.

- [ ] **Step 2: Confirm the brain answers**

Run: `curl -s http://127.0.0.1:8080/health`
Expected: a 200 with a healthy payload. If this fails, stop — see the prerequisite above.

- [ ] **Step 3: Add the brain shots**

Append to `SHOTS` in `website/scripts/capture/shots.js`. Read `client/src/pages/owner/BrainPage.jsx` in the capture worktree first and record the real tab labels — use them verbatim rather than the placeholders below if they differ.

```js
  {
    id: 'brain-acts/01-alert',
    app: 'dashboard',
    route: '/brain',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Pulse',
    actions: [],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Brain pulse panel listing today’s ranked issues',
    caption: 'The brain ranks today by rupees at stake',
  },
  {
    id: 'brain-acts/02-detail',
    app: 'dashboard',
    route: '/brain',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Pulse',
    actions: [{ type: 'click', target: 'text:Inventory' }],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Inventory alert panel showing the ingredient about to run out',
    caption: 'It names the ingredient, and what it costs you',
  },
  {
    id: 'brain-acts/03-done',
    app: 'dashboard',
    route: '/menu',
    viewport: { width: 1440, height: 900 },
    dpr: 2,
    waitFor: 'text:Menu',
    actions: [],
    clip: { x: 0, y: 60, width: 1440, height: 780 },
    width: 1100,
    alt: 'Menu page showing the dish switched off after the fix was applied',
    caption: 'One tap, and the dish is off the menu',
  },
```

- [ ] **Step 4: Capture and process**

Run: `cd website && npm run capture:preflight && npm run capture && npm run frames`
Expected: seven frames total, all within budget. Open each brain frame and confirm no 503 state, no empty panel, and no error toast.

- [ ] **Step 5: Add the section copy**

In `website/data/site.js`, after `counterFlow`:

```js
  brainActs: {
    eyebrow: 'It doesn’t just tell you',
    title: 'The fix, already attached to the button that does it.',
    sub: 'Ranked by the rupees at stake, in your manager’s words.',
    note: 'Demo data',
  },
```

- [ ] **Step 6: Render it as section 2**

In `website/app/page.js`, insert immediately after `<Hero />` and before the `<Marquee />` section, mirroring the counter section's markup but with `id="brain-acts"`, `SITE.brainActs` copy, and `<FrameSequence sequence="brain-acts" />`.

- [ ] **Step 7: Test, build, verify**

Run: `cd website && npm test && npm run build`
Expected: PASS and a clean build. Then check the page in the browser as in Task 5 Step 5.

- [ ] **Step 8: Commit**

```bash
git add website/scripts/capture/shots.js website/public/frames website/app/page.js website/data/site.js
git commit -m "feat(website): brain-acts section built from real brain captures"
```

---

## Self-Review

**Spec coverage.** Capture environment → Task 1. Capture script and manifest → Task 2. Frame processing, 60 KB budget, `manifest.json` with the source SHA → Task 3. `FrameSequence`, reduced motion, IntersectionObserver, keyboard steps, `next/image` dimensions → Task 4. Section 2 → Task 6; the pipeline's first consumer → Task 5. Frame-budget, manifest-integrity and no-PII tests → Tasks 2 and 3.

**Deferred to Plan B, by design:** sections 3–10 proper, the section rail, the three cuts, the `data/site.js` price correction, deleting `public/screens` and `public/screenshots`, and the sitemap reconciliation. The Marketing Kit section additionally needs a non-prod seed — `seed-marketing-demo-prod.js` refuses to run unless `MONGODB_URI` names the `restrobomb` production database, so Plan B must add a local variant before section 7 can be captured.

**Ordering note.** The spec named section 2 as the pipeline's first consumer. This plan proves the pipeline with the counter flow instead, because the counter flow needs only Node and Mongo while section 2 needs a Python service and two secrets that aren't on this machine. The pipeline is what Plan A exists to prove; gating it behind an unavailable credential would have blocked all six tasks instead of one.
