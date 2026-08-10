# UAT Environment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up a self-contained UAT environment on the Hostinger VPS with its own MongoDB, PostgreSQL and PostgREST, fed by a sanitized 10-day replica of production, auto-deploying on every push to `main`.

**Architecture:** Repository work (Tasks 1–6) is done on the Mac and pushed; server work (Tasks 7–15) is executed over SSH on the VPS. The app is brought up and validated on `localhost` **before** DNS is touched, so a DNS problem can never block validating the application. Every script that writes data asserts `APP_ENV=uat` and a loopback Mongo URI first.

**Tech Stack:** Ubuntu, Node 20, Python 3.10+, MongoDB 7, PostgreSQL 16, PostgREST, Mailpit, PM2, nginx, certbot with the Cloudflare DNS plugin.

**Spec:** `docs/superpowers/specs/2026-08-06-uat-environment-design.md`

## Global Constraints

- Node 20 LTS; Python 3.10+; the brain's virtualenv is named **`.venv-prod`** on UAT too, matching prod so one deploy script serves both.
- Repo root on the VPS is `/var/www/restrobomb`. Ports: Node 8000, brain 8080, Mongo 27017, Postgres 5432, PostgREST 3001, Mailpit 1025/8025 — **all datastores bound to `127.0.0.1`**. Only 22, 80, 443 open at the firewall.
- Hostnames: `uat.restrobomb.com`, `*.uat.restrobomb.com`, `finder.uat.restrobomb.com`, `fleet.uat.restrobomb.com`, `mail.uat.restrobomb.com`.
- Server tests run with `node --test` and `node:assert/strict`. On this Mac, `mongodb-memory-server` requires `MONGOMS_ARCH=arm64`.
- Every `tools/uat/*` script aborts unless `APP_ENV=uat` **and** `MONGODB_URI` points at loopback.
- Prod Atlas is read via a **read-only** user. No UAT process ever holds a writable prod credential.
- Never `git push origin main` from this work. Commit to a branch and push that branch.

---

## File Structure

**Created in the repo:**

| Path | Responsibility |
|---|---|
| `server/src/config/envGuard.js` | Boot assertion: `APP_ENV=uat` must not pair with an Atlas URI |
| `server/src/config/envGuard.test.js` | Tests for the guard |
| `client/src/components/EnvBadge.jsx` | The persistent `UAT` corner chip |
| `tools/uat/collections.js` | Model→collection map and the windowed / full / never-copied classification |
| `tools/uat/collections.test.js` | Tests: every model is classified, no model in two lists |
| `tools/uat/sanitize-uat.js` | Deterministic sanitizer, runs against UAT Mongo only |
| `tools/uat/sanitize-uat.test.js` | Tests for determinism and coverage |
| `tools/uat/refresh-uat-data.sh` | Tiered dump from Atlas, restore, sanitize |
| `tools/uat/deploy-uat.sh` | Deploy, rollback, lockfile |
| `tools/uat/smoke-uat.sh` | Post-deploy health gate |
| `deploy/uat/postgres-bootstrap.sql` | Supabase-compatible roles and the `auth.*` shim |
| `deploy/uat/postgrest.conf` | PostgREST configuration |
| `deploy/uat/nginx-uat.conf` | All five vhosts plus the loopback `/rest/v1` shim |
| `deploy/uat/systemd/*.service`, `*.timer` | `restrobomb-brain`, `postgrest`, `mailpit`, `uat-deploy-poll` |
| `e2e/.env.e2e.uat` | Playwright targets for UAT |
| `docs/RUNBOOK-uat-environment.md` | Rebuild-from-scratch runbook |

**Already present, no change needed:** `DISABLE_CRONS` (`server/server.js:77`, also gates Baileys at `:114`) and `WHATSAPP_DISABLE_BOOT`. The brain's `ingest/refresh_scheduler.py` is not auto-started from `app.py`.

---

## Task 0: Prerequisites (manual, do these first)

None of these can be scripted from here — each needs a console login. Tasks 8
through 12 will block without them.

- [ ] **MongoDB Atlas read-only user.** In the prod cluster
  (`cluster0.tcrtjr8.mongodb.net`), create a database user with the
  **`read`** role on the production database only — not `readWrite`, not
  `atlasAdmin`. Add the VPS's public IP to the project's IP Access List. Record
  the connection string as `PROD_READONLY_URI`. This is the only production
  credential that will exist on the UAT box, and Task 11 Step 2 verifies it
  genuinely cannot write.

- [ ] **Cloudflare account and zone-scoped API token.** Sign up (Free is
  enough). Create an API token with `Zone:DNS:Edit` on `restrobomb.com` only.
  Do not add the zone yet — Task 12 does that in the right order.

- [ ] **Anthropic API key for UAT.** A separate key from prod's, so a runaway
  agent loop on UAT cannot exhaust the production budget.

- [ ] **DO Spaces bucket `restrobomb-uat`** with its own access key pair.
  Without a separate bucket, images uploaded during testing land in the
  production bucket and are served from the production CDN.

- [ ] **VPS public IP and SSH access** confirmed, and you can `sudo`.

- [ ] **Record the VPS IP** — Task 12 Step 5 needs it for the DNS records.

---

## Task 1: Boot guard against a production database URI

**Files:**
- Create: `server/src/config/envGuard.js`
- Create: `server/src/config/envGuard.test.js`
- Modify: `server/server.js` (call the guard before `mongoose.connect`)

**Interfaces:**
- Produces: `assertEnvSafety(env)` — throws `Error` when `env.APP_ENV === 'uat'` and `env.MONGODB_URI` contains a non-loopback host. Returns `undefined` otherwise.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/config/envGuard.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assertEnvSafety } from './envGuard.js';

describe('assertEnvSafety', () => {
  test('throws when APP_ENV=uat points at an Atlas cluster', () => {
    assert.throws(
      () => assertEnvSafety({
        APP_ENV: 'uat',
        MONGODB_URI: 'mongodb+srv://u:p@cluster0.tcrtjr8.mongodb.net/tableos',
      }),
      /UAT refuses a non-loopback MONGODB_URI/,
    );
  });

  test('throws when APP_ENV=uat points at any remote host', () => {
    assert.throws(
      () => assertEnvSafety({
        APP_ENV: 'uat',
        MONGODB_URI: 'mongodb://10.0.0.5:27017/tableos',
      }),
      /UAT refuses a non-loopback MONGODB_URI/,
    );
  });

  test('allows APP_ENV=uat on loopback', () => {
    assert.doesNotThrow(() => assertEnvSafety({
      APP_ENV: 'uat',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/restrobomb_uat',
    }));
  });

  test('allows localhost hostname form', () => {
    assert.doesNotThrow(() => assertEnvSafety({
      APP_ENV: 'uat',
      MONGODB_URI: 'mongodb://localhost:27017/restrobomb_uat',
    }));
  });

  test('is inert when APP_ENV is not uat', () => {
    assert.doesNotThrow(() => assertEnvSafety({
      APP_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://u:p@cluster0.tcrtjr8.mongodb.net/tableos',
    }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/config/envGuard.test.js`
Expected: FAIL — cannot find module `./envGuard.js`.

- [ ] **Step 3: Write the implementation**

```javascript
// server/src/config/envGuard.js

/**
 * UAT holds a sanitized replica of production. A pasted prod MONGODB_URI would
 * silently write live data, so refuse to boot instead. Loopback only.
 */
const LOOPBACK = /@?(127\.0\.0\.1|localhost|\[::1\])[:/]/;

export function assertEnvSafety(env = process.env) {
  if (env.APP_ENV !== 'uat') return;

  const uri = env.MONGODB_URI || '';
  if (!LOOPBACK.test(uri)) {
    throw new Error(
      'UAT refuses a non-loopback MONGODB_URI. APP_ENV=uat requires MongoDB on ' +
      '127.0.0.1. Refusing to start so production data is not written.',
    );
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/config/envGuard.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Wire the guard into boot**

In `server/server.js`, add the import beside the other `src/` imports:

```javascript
import { assertEnvSafety } from './src/config/envGuard.js';
```

Then call it as the **first statement** inside the startup function, before any
`mongoose.connect` call:

```javascript
assertEnvSafety(process.env);
```

- [ ] **Step 6: Verify the guard fires**

Run: `cd server && APP_ENV=uat MONGODB_URI='mongodb+srv://x@cluster0.tcrtjr8.mongodb.net/t' node server.js`
Expected: process exits non-zero, printing `UAT refuses a non-loopback MONGODB_URI`.

- [ ] **Step 7: Commit**

```bash
git add server/src/config/envGuard.js server/src/config/envGuard.test.js server/server.js
git commit -m "feat(uat): refuse to boot when APP_ENV=uat points at a remote database"
```

---

## Task 2: UAT badge in the dashboard

**Files:**
- Create: `client/src/components/EnvBadge.jsx`
- Modify: `client/src/App.jsx` (render the badge once, above the router)

**Interfaces:**
- Consumes: `import.meta.env.VITE_APP_ENV`
- Produces: default-exported `EnvBadge` React component; renders `null` unless `VITE_APP_ENV === 'uat'`.

- [ ] **Step 1: Create the component**

The codebase uses real inline SVG icons, never emoji. This badge needs no icon —
text only, fixed to the bottom-left so it never covers the top navigation.

```jsx
// client/src/components/EnvBadge.jsx

/**
 * UAT's data is a sanitized copy of production and looks identical. The URL is
 * otherwise the only signal you are not on the live box, which is not enough.
 */
export default function EnvBadge() {
  if (import.meta.env.VITE_APP_ENV !== 'uat') return null;

  return (
    <div
      aria-label="UAT environment"
      className="fixed bottom-3 left-3 z-[9999] select-none rounded-md bg-amber-500/90
                 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider
                 text-white shadow-lg pointer-events-none"
    >
      UAT
    </div>
  );
}
```

- [ ] **Step 2: Render it in `App.jsx`**

Add the import alongside the other component imports, then render `<EnvBadge />`
as the first child of the outermost fragment or wrapper element that `App`
returns, so it is present on every route including `/kitchen` and the superadmin
layout.

```jsx
import EnvBadge from './components/EnvBadge';
```

- [ ] **Step 3: Verify locally**

Run: `cd client && VITE_APP_ENV=uat npm run dev`
Expected: an amber `UAT` chip in the bottom-left on every route.

Run: `cd client && npm run dev`
Expected: no chip (the variable is unset).

- [ ] **Step 4: Commit**

```bash
git add client/src/components/EnvBadge.jsx client/src/App.jsx
git commit -m "feat(uat): persistent UAT badge driven by VITE_APP_ENV"
```

---

## Task 3: Collection classification

Mongoose derives collection names by lower-casing and pluralising the model
name. Rather than hand-writing 108 collection names and getting one wrong, the
classification is keyed by **model name** and the real collection name is read
from the registered Mongoose model.

**Files:**
- Create: `tools/uat/collections.js`
- Create: `tools/uat/collections.test.js`

**Interfaces:**
- Produces:
  - `WINDOWED: string[]` — model names dumped with a 10-day `createdAt` filter
  - `FULL: string[]` — model names dumped whole
  - `NEVER: string[]` — model names never copied
  - `TIER_B: string[]` — model names refreshed weekly, not per deploy
  - `async resolveCollections()` → `{ windowed: string[], full: string[], never: string[], tierB: string[], unclassified: string[] }`, values being real collection names.

- [ ] **Step 1: Write the failing test**

```javascript
// tools/uat/collections.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { WINDOWED, FULL, NEVER, TIER_B, resolveCollections } from './collections.js';

describe('collection classification', () => {
  test('no model appears in more than one list', () => {
    const all = [...WINDOWED, ...FULL, ...NEVER, ...TIER_B];
    const dupes = all.filter((m, i) => all.indexOf(m) !== i);
    assert.deepEqual(dupes, [], `models classified twice: ${dupes.join(', ')}`);
  });

  test('secret-bearing models are never copied', () => {
    for (const m of ['WhatsappAuthState', 'WhatsappInstance', 'PairingSession']) {
      assert.ok(NEVER.includes(m), `${m} must be in NEVER`);
    }
  });

  test('DailyCounter is a full copy so order numbering stays correct', () => {
    assert.ok(FULL.includes('DailyCounter'));
  });

  test('the finder corpus is tier B, not per-deploy', () => {
    assert.ok(TIER_B.includes('FinderRestaurant'));
    assert.ok(!WINDOWED.includes('FinderRestaurant'));
    assert.ok(!FULL.includes('FinderRestaurant'));
  });

  test('resolveCollections returns real lowercase collection names', async () => {
    const r = await resolveCollections();
    assert.ok(r.full.includes('restaurants'), 'Restaurant should map to restaurants');
    assert.ok(r.windowed.includes('orders'), 'Order should map to orders');
    assert.ok(r.tierB.includes('finderrestaurants'));
  });

  test('every model file in server/src/models is classified', async () => {
    const r = await resolveCollections();
    assert.deepEqual(
      r.unclassified, [],
      `unclassified models leak into UAT unsanitized: ${r.unclassified.join(', ')}`,
    );
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync && MONGOMS_ARCH=arm64 node --test tools/uat/collections.test.js`
Expected: FAIL — cannot find module `./collections.js`.

- [ ] **Step 3: Write the implementation**

```javascript
// tools/uat/collections.js
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODELS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '../../server/src/models',
);

/** High-volume time series — dumped with a rolling 10-day createdAt filter. */
export const WINDOWED = [
  'Order', 'OrderAudit', 'TableSession', 'StockLog', 'PrintJob', 'DailyStock',
  'WasteLog', 'Payment', 'Notification', 'PushEvent', 'AuditLog',
  'ConnectAuditLog', 'OfflineOpAudit', 'MarketingEvent', 'TreeAnalyticsEvent',
  'UpsellEvent', 'WhatsappSendLog', 'AggregatorAlert', 'DynoStockChange',
  'DynoOrderHistory', 'Complaint', 'Review', 'WaitlistEntry',
  'LoyaltyTransaction', 'OfferRedemption', 'ShiftReport', 'Expense',
  'PurchaseOrder', 'Session', 'GrievanceTicket', 'SupportTicket',
  'InventoryAlert', 'Alert', 'MrrSnapshot', 'MarketingScan',
  'MarketingBroadcast', 'MarketingReview',
];

/** Reference and configuration — dumped whole. */
export const FULL = [
  'Restaurant', 'RestaurantGroup', 'Admin', 'Staff', 'Rider', 'Table',
  'MergedTable', 'Menu', 'MenuItem', 'Ingredient', 'IngredientCategory',
  'Recipe', 'Preparation', 'Supplier', 'ComboTemplate', 'Offer', 'Voucher',
  'PackagingRule', 'ExpenseCategory', 'CustomRole', 'DailyCounter',
  'NumberLease', 'Customer', 'WhatsappOptIn', 'MenuIntelligenceReport',
  'PnlAdjustment', 'MarketingContentPlan', 'MarketingCompetitorCache',
  'DynoCatalog',
];

/**
 * Never copied. Live credentials (Baileys sessions, pairing tokens, push
 * endpoints) or sales-prospect PII with no product value on UAT.
 */
export const NEVER = [
  'WhatsappAuthState', 'WhatsappInstance', 'PushSubscription',
  'OwnerPushSubscription', 'RiderPushSubscription', 'MarketingPushSubscription',
  'PairingSession', 'ConnectPairingSession', 'ConnectImport',
  'Lead', 'CateringLead', 'FinderWaitlist',
];

/** Static corpora — refreshed weekly, not on every deploy. */
export const TIER_B = ['FinderRestaurant'];

/** Loads every model module so Mongoose registers it, then reads real names. */
export async function resolveCollections() {
  const mongoose = (await import('mongoose')).default;
  const entries = await readdir(MODELS_DIR);
  const modelFiles = entries.filter(
    (f) => f.endsWith('.js') && !f.endsWith('.test.js'),
  );

  for (const f of modelFiles) {
    await import(pathToFileURL(path.join(MODELS_DIR, f)).href);
  }

  const nameOf = (model) => mongoose.models[model]?.collection?.name ?? null;
  const map = (list) => list.map(nameOf).filter(Boolean);

  const classified = new Set([...WINDOWED, ...FULL, ...NEVER, ...TIER_B]);
  const unclassified = Object.keys(mongoose.models).filter(
    (m) => !classified.has(m),
  );

  return {
    windowed: map(WINDOWED),
    full: map(FULL),
    never: map(NEVER),
    tierB: map(TIER_B),
    unclassified,
  };
}
```

- [ ] **Step 4: Run the test**

Run: `MONGOMS_ARCH=arm64 node --test tools/uat/collections.test.js`
Expected: the first five tests PASS. The sixth (`every model file is classified`) will likely FAIL and print the model names it found that are not in any list.

- [ ] **Step 5: Classify whatever the test reported**

Add each reported model to exactly one of `WINDOWED`, `FULL`, `NEVER` or
`TIER_B`. Decision rule: does it carry a credential or third-party PII
(`NEVER`); is it high-volume and timestamped (`WINDOWED`); is it a static
corpus (`TIER_B`); otherwise `FULL`.

- [ ] **Step 6: Re-run until green**

Run: `MONGOMS_ARCH=arm64 node --test tools/uat/collections.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 7: Commit**

```bash
git add tools/uat/collections.js tools/uat/collections.test.js
git commit -m "feat(uat): classify every model for the prod->UAT replica"
```

---

## Task 4: Deterministic sanitizer

**Files:**
- Create: `tools/uat/sanitize-uat.js`
- Create: `tools/uat/sanitize-uat.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks at runtime; conceptually pairs with Task 3.
- Produces:
  - `fakeName(id: string): string`, `fakePhone(id: string): string`, `fakeEmail(id: string): string` — pure, deterministic in `id`
  - `async sanitize(db)` → `{ customers: number, staff: number, restaurants: number, dropped: number }`, where `db` is a native `Db` handle.

- [ ] **Step 1: Write the failing test**

```javascript
// tools/uat/sanitize-uat.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { fakeName, fakePhone, fakeEmail, sanitize } from './sanitize-uat.js';

describe('sanitize helpers', () => {
  test('are deterministic in the id', () => {
    assert.equal(fakeName('abc123'), fakeName('abc123'));
    assert.equal(fakePhone('abc123'), fakePhone('abc123'));
    assert.equal(fakeEmail('abc123'), fakeEmail('abc123'));
  });

  test('differ across ids', () => {
    assert.notEqual(fakePhone('abc123'), fakePhone('def456'));
  });

  test('phones land in the reserved test range', () => {
    assert.match(fakePhone('abc123'), /^\+9199999\d{5}$/);
  });

  test('emails use an undeliverable domain', () => {
    assert.match(fakeEmail('abc123'), /@uat\.invalid$/);
  });
});

describe('sanitize', () => {
  let mongoServer, client, db;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    client = new MongoClient(mongoServer.getUri());
    await client.connect();
    db = client.db('uat');
  });

  after(async () => {
    await client.close();
    await mongoServer.stop();
  });

  test('scrubs customer PII and wipes restaurant secrets', async () => {
    await db.collection('customers').insertOne({
      name: 'Real Person', phone: '+919820011223', email: 'real@gmail.com',
    });
    await db.collection('restaurants').insertOne({
      name: 'Sip & Kush',
      printAgentToken: 'live-token',
      printAgents: [{ agentId: 'a1', token: 'live-agent-token' }],
      integrations: { dyno: { tokenSecret: 'live-secret' } },
    });
    await db.collection('pushsubscriptions').insertOne({ endpoint: 'https://fcm/x' });

    const result = await sanitize(db);

    const c = await db.collection('customers').findOne({});
    assert.notEqual(c.name, 'Real Person');
    assert.match(c.phone, /^\+9199999\d{5}$/);
    assert.match(c.email, /@uat\.invalid$/);

    const r = await db.collection('restaurants').findOne({});
    assert.equal(r.name, 'Sip & Kush', 'store names are kept deliberately');
    assert.equal(r.printAgentToken, null);
    assert.equal(r.printAgents[0].token, null);
    assert.equal(r.integrations.dyno.tokenSecret, null);

    assert.equal(await db.collection('pushsubscriptions').countDocuments(), 0);
    assert.equal(result.customers, 1);
  });

  test('is idempotent — a second pass changes nothing', async () => {
    const before = await db.collection('customers').findOne({});
    await sanitize(db);
    const after = await db.collection('customers').findOne({});
    assert.equal(after.phone, before.phone);
  });
});

describe('hardcoded collection names', () => {
  test('every name the sanitizer touches is a real Mongoose collection', async () => {
    const { resolveCollections } = await import('./collections.js');
    const r = await resolveCollections();
    const real = new Set([...r.windowed, ...r.full, ...r.never, ...r.tierB]);

    const { TOUCHED } = await import('./sanitize-uat.js');
    const bogus = TOUCHED.filter((c) => !real.has(c));
    assert.deepEqual(
      bogus, [],
      `sanitizer targets collections that do not exist — Mongoose pluralisation ` +
      `differs from the guess: ${bogus.join(', ')}`,
    );
  });
});
```

This test is the reason the sanitizer cannot quietly no-op. Mongoose's
pluralisation is not always the obvious form (`Staff` in particular), and a
misspelt collection name would silently sanitize nothing while every other
check still passed.

- [ ] **Step 2: Run the test to verify it fails**

Run: `MONGOMS_ARCH=arm64 node --test tools/uat/sanitize-uat.test.js`
Expected: FAIL — cannot find module `./sanitize-uat.js`.

- [ ] **Step 3: Write the implementation**

```javascript
// tools/uat/sanitize-uat.js
import crypto from 'node:crypto';

/**
 * Fakes are derived from a hash of the document _id, so the same diner gets the
 * same fake identity on every refresh. Demo narratives stay coherent across
 * resets and diffs between refreshes stay readable.
 */
const h = (id) => crypto.createHash('sha256').update(String(id)).digest();

const FIRST = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Sara', 'Vivaan',
  'Anaya', 'Arjun', 'Ishita', 'Nikhil', 'Priya', 'Rahul', 'Tara', 'Yash'];
const LAST = ['Sharma', 'Patel', 'Nair', 'Iyer', 'Khan', 'Reddy', 'Gupta',
  'Mehta', 'Joshi', 'Rao', 'Desai', 'Bose'];

export function fakeName(id) {
  const d = h(id);
  return `${FIRST[d[0] % FIRST.length]} ${LAST[d[1] % LAST.length]}`;
}

/** +9199999xxxxx — a reserved range that routes nowhere. */
export function fakePhone(id) {
  const d = h(id);
  const n = ((d.readUInt32BE(0) % 100000) + 100000).toString().slice(1);
  return `+9199999${n}`;
}

export function fakeEmail(id) {
  return `${h(id).toString('hex').slice(0, 12)}@uat.invalid`;
}

/** bcrypt hash of "uat-password" — one known credential for every UAT account. */
const UAT_PASSWORD_HASH =
  '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

/** Collections carrying denormalised customer identity. */
const CUSTOMER_ECHO = [
  'orders', 'tablesessions', 'waitlistentries', 'reviews', 'complaints',
  'loyaltytransactions', 'whatsappoptins',
];

/** Accounts — undeliverable email, one known password. */
const ACCOUNTS = ['staffs', 'admins', 'riders'];

/** Dropped outright. Belt and braces: these are also in collections.js NEVER. */
const DROP = [
  'pushsubscriptions', 'ownerpushsubscriptions', 'riderpushsubscriptions',
  'marketingpushsubscriptions', 'whatsappauthstates', 'whatsappinstances',
  'pairingsessions', 'connectpairingsessions',
];

/** Every collection this module names — cross-checked against Mongoose in tests. */
export const TOUCHED = [
  'customers', 'restaurants', ...CUSTOMER_ECHO, ...ACCOUNTS, ...DROP,
];

export async function sanitize(db) {
  let customers = 0, staff = 0, restaurants = 0, dropped = 0;

  // Customers — name, phone, email keyed off _id.
  for await (const doc of db.collection('customers').find({}, {
    projection: { _id: 1 },
  })) {
    await db.collection('customers').updateOne({ _id: doc._id }, {
      $set: {
        name: fakeName(doc._id),
        phone: fakePhone(doc._id),
        email: fakeEmail(doc._id),
      },
    });
    customers += 1;
  }

  // Orders and sessions carry denormalised customer fields. Key them off the
  // customer id where present so they agree with the customers collection.
  for (const coll of CUSTOMER_ECHO) {
    for await (const doc of db.collection(coll).find({}, {
      projection: { _id: 1, customerId: 1, customer: 1 },
    })) {
      const seed = doc.customerId || doc._id;
      const $set = {};
      if (doc.customer?.name !== undefined) $set['customer.name'] = fakeName(seed);
      if (doc.customer?.phone !== undefined) $set['customer.phone'] = fakePhone(seed);
      if (doc.customer?.email !== undefined) $set['customer.email'] = fakeEmail(seed);
      // Top-level variants used by some collections.
      if (doc.customerName !== undefined) $set.customerName = fakeName(seed);
      if (doc.customerPhone !== undefined) $set.customerPhone = fakePhone(seed);
      if (doc.phone !== undefined) $set.phone = fakePhone(seed);
      if (Object.keys($set).length) {
        await db.collection(coll).updateOne({ _id: doc._id }, { $set });
      }
    }
  }

  // Staff and admins — undeliverable email, one known password.
  for (const coll of ACCOUNTS) {
    for await (const doc of db.collection(coll).find({}, {
      projection: { _id: 1, email: 1, phone: 1 },
    })) {
      const $set = { password: UAT_PASSWORD_HASH };
      if (doc.email !== undefined) $set.email = fakeEmail(doc._id);
      if (doc.phone !== undefined) $set.phone = fakePhone(doc._id);
      await db.collection(coll).updateOne({ _id: doc._id }, { $set });
      staff += 1;
    }
  }

  // Restaurant secrets. Store names are kept — they are public and they are
  // what makes the demos useful.
  const rRes = await db.collection('restaurants').updateMany({}, {
    $set: {
      printAgentToken: null,
      'integrations.dyno.tokenSecret': null,
      'integrations.gmb.accessToken': null,
      'integrations.gmb.refreshToken': null,
      'settings.payment.credentials': null,
    },
  });
  restaurants = rRes.matchedCount;

  await db.collection('restaurants').updateMany(
    { 'printAgents.0': { $exists: true } },
    { $set: { 'printAgents.$[].token': null } },
  );

  for (const coll of DROP) {
    const res = await db.collection(coll).deleteMany({});
    dropped += res.deletedCount;
  }

  return { customers, staff, restaurants, dropped };
}
```

- [ ] **Step 4: Run the test**

Run: `MONGOMS_ARCH=arm64 node --test tools/uat/sanitize-uat.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Add the CLI entry point**

Append to `tools/uat/sanitize-uat.js`:

```javascript
// CLI: node tools/uat/sanitize-uat.js
if (import.meta.url === `file://${process.argv[1]}`) {
  const { MongoClient } = await import('mongodb');
  const uri = process.env.MONGODB_URI || '';

  if (process.env.APP_ENV !== 'uat') {
    console.error('refusing to run: APP_ENV is not "uat"');
    process.exit(1);
  }
  if (!/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(uri)) {
    console.error('refusing to run: MONGODB_URI is not loopback');
    process.exit(1);
  }

  const client = new MongoClient(uri);
  await client.connect();
  const result = await sanitize(client.db());
  console.log('sanitized', result);
  await client.close();
}
```

- [ ] **Step 6: Verify the CLI refuses unsafe input**

Run: `APP_ENV=production MONGODB_URI=mongodb://127.0.0.1:27017/x node tools/uat/sanitize-uat.js`
Expected: exit 1, `refusing to run: APP_ENV is not "uat"`.

Run: `APP_ENV=uat MONGODB_URI='mongodb+srv://x@cluster0.tcrtjr8.mongodb.net/t' node tools/uat/sanitize-uat.js`
Expected: exit 1, `refusing to run: MONGODB_URI is not loopback`.

- [ ] **Step 7: Commit**

```bash
git add tools/uat/sanitize-uat.js tools/uat/sanitize-uat.test.js
git commit -m "feat(uat): deterministic sanitizer for the prod replica"
```

---

## Task 5: Data refresh script

**Files:**
- Create: `tools/uat/refresh-uat-data.sh`

**Interfaces:**
- Consumes: `resolveCollections()` from Task 3, `sanitize-uat.js` CLI from Task 4.
- Produces: `refresh-uat-data.sh [--tier-b] [--force]`; writes the cache marker `/var/tmp/uat-dump/.fetched-at`.

- [ ] **Step 1: Write the script**

```bash
#!/usr/bin/env bash
# tools/uat/refresh-uat-data.sh — pull a sanitized slice of production into UAT.
#
# Tier A (default): reference collections in full, time series over 10 days.
# Tier B (--tier-b): the static finder corpus.
#
# The dump is cached for 6 hours so several deploys in one afternoon cost
# production a single read.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DUMP_DIR=/var/tmp/uat-dump
CACHE_MARKER="$DUMP_DIR/.fetched-at"
CACHE_SECONDS=21600   # 6 hours
WINDOW_DAYS=10

TIER_B=false
FORCE=false
for arg in "$@"; do
  case "$arg" in
    --tier-b) TIER_B=true ;;
    --force)  FORCE=true ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

# ---- safety gate -----------------------------------------------------------
[ "${APP_ENV:-}" = "uat" ] || { echo "refusing: APP_ENV is not uat" >&2; exit 1; }
case "${MONGODB_URI:-}" in
  *127.0.0.1*|*localhost*) ;;
  *) echo "refusing: MONGODB_URI is not loopback" >&2; exit 1 ;;
esac
[ -n "${PROD_READONLY_URI:-}" ] || { echo "PROD_READONLY_URI is unset" >&2; exit 1; }

# ---- collection lists ------------------------------------------------------
cd "$REPO_ROOT"
LISTS="$(node -e '
  import("./tools/uat/collections.js").then(async (m) => {
    const r = await m.resolveCollections();
    if (r.unclassified.length) {
      console.error("WARNING unclassified models, NOT copied to UAT: " + r.unclassified.join(", "));
    }
    console.log(JSON.stringify(r));
    process.exit(0);
  });
')"
WINDOWED=$(echo "$LISTS" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).windowed.join(" ")))')
FULL=$(echo "$LISTS"     | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).full.join(" ")))')
TIERB=$(echo "$LISTS"    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tierB.join(" ")))')

# ---- dump ------------------------------------------------------------------
cache_fresh() {
  [ "$FORCE" = false ] && [ -f "$CACHE_MARKER" ] &&
  [ $(( $(date +%s) - $(cat "$CACHE_MARKER") )) -lt "$CACHE_SECONDS" ]
}

if cache_fresh; then
  echo "==> using cached dump ($(( ($(date +%s) - $(cat "$CACHE_MARKER")) / 60 )) min old)"
else
  echo "==> dumping from production (read-only user)"
  rm -rf "$DUMP_DIR"; mkdir -p "$DUMP_DIR"

  SINCE=$(date -u -d "${WINDOW_DAYS} days ago" +%Y-%m-%dT%H:%M:%SZ)
  for c in $WINDOWED; do
    echo "  - $c (since $SINCE)"
    mongodump --uri="$PROD_READONLY_URI" --collection="$c" \
      --query="{\"createdAt\":{\"\$gte\":{\"\$date\":\"$SINCE\"}}}" \
      --out="$DUMP_DIR" --quiet
  done

  for c in $FULL; do
    echo "  - $c (full)"
    mongodump --uri="$PROD_READONLY_URI" --collection="$c" --out="$DUMP_DIR" --quiet
  done

  date +%s > "$CACHE_MARKER"
fi

if [ "$TIER_B" = true ]; then
  echo "==> dumping tier B (finder corpus)"
  for c in $TIERB; do
    echo "  - $c (full)"
    mongodump --uri="$PROD_READONLY_URI" --collection="$c" --out="$DUMP_DIR" --quiet
  done
fi

# ---- restore ---------------------------------------------------------------
SRC_DB=$(basename "$(find "$DUMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -1)")
echo "==> restoring into UAT (dropping matching collections first)"
mongorestore --uri="$MONGODB_URI" --drop \
  --nsFrom="${SRC_DB}.*" --nsTo="$(basename "${MONGODB_URI##*/}").*" \
  "$DUMP_DIR" --quiet

# ---- sanitize --------------------------------------------------------------
echo "==> sanitizing"
node "$REPO_ROOT/tools/uat/sanitize-uat.js"

echo "==> done"
```

- [ ] **Step 2: Make it executable and lint it**

```bash
chmod +x tools/uat/refresh-uat-data.sh
bash -n tools/uat/refresh-uat-data.sh   # syntax check
```
Expected: no output.

- [ ] **Step 3: Verify the safety gates on the Mac (no prod credentials set)**

Run: `APP_ENV=production ./tools/uat/refresh-uat-data.sh`
Expected: exit 1, `refusing: APP_ENV is not uat`.

Run: `APP_ENV=uat MONGODB_URI='mongodb+srv://x@cluster0.tcrtjr8.mongodb.net/t' ./tools/uat/refresh-uat-data.sh`
Expected: exit 1, `refusing: MONGODB_URI is not loopback`.

- [ ] **Step 4: Commit**

```bash
git add tools/uat/refresh-uat-data.sh
git commit -m "feat(uat): tiered, cached, sanitized data refresh from prod"
```

---

## Task 6: Server configuration files

**Files:**
- Create: `deploy/uat/postgres-bootstrap.sql`
- Create: `deploy/uat/postgrest.conf`
- Create: `deploy/uat/nginx-uat.conf`
- Create: `deploy/uat/systemd/restrobomb-brain.service`
- Create: `deploy/uat/systemd/postgrest.service`
- Create: `deploy/uat/systemd/mailpit.service`

**Interfaces:**
- Produces: files copied verbatim onto the VPS in Tasks 8, 12 and 13. Placeholders written as `__UPPERCASE__` are substituted on the server; there are exactly three: `__PGREST_DB_PASSWORD__`, `__PGREST_JWT_SECRET__`, `__UAT_DOMAIN__`.

- [ ] **Step 1: Postgres bootstrap**

Six migrations (`00001`, `00011`, `00015`, `00016`, `00024`, `0007_training_aggregates`) reference Supabase's `anon` / `authenticated` / `service_role` roles and `auth.jwt()`. Plain Postgres has none of these, so they are created first.

```sql
-- deploy/uat/postgres-bootstrap.sql
-- Supabase-compatible roles and auth shim for a self-hosted Postgres.
-- Run BEFORE any migration in sling-agentic-module/supabase/migrations.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN
    CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD '__PGREST_DB_PASSWORD__';
  END IF;
END
$$;

GRANT anon, authenticated, service_role TO authenticator;

CREATE SCHEMA IF NOT EXISTS auth;

-- PostgREST puts the verified JWT payload in the request.jwt.claims GUC.
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
  LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
  LANGUAGE sql STABLE AS $$
  SELECT nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT auth.jwt() ->> 'role'
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth   TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
```

- [ ] **Step 2: PostgREST configuration**

```
# deploy/uat/postgrest.conf
db-uri        = "postgres://authenticator:__PGREST_DB_PASSWORD__@127.0.0.1:5432/restrobomb_uat"
db-schemas    = "public"
db-anon-role  = "anon"
db-pool       = 10
jwt-secret    = "__PGREST_JWT_SECRET__"
server-host   = "127.0.0.1"
server-port   = 3001
log-level     = "error"
```

- [ ] **Step 3: nginx vhosts**

`supabase-py` requests `{supabase_url}/rest/v1/<table>`. PostgREST serves tables at the root, so a loopback-only server block on 8001 strips the prefix.

```nginx
# deploy/uat/nginx-uat.conf
upstream uat_api  { server 127.0.0.1:8000; keepalive 64; }
upstream uat_rest { server 127.0.0.1:3001; keepalive 16; }

# Loopback-only Supabase-REST shim. supabase_url = http://127.0.0.1:8001
server {
    listen 127.0.0.1:8001;
    server_name _;
    location /rest/v1/ {
        rewrite ^/rest/v1/(.*) /$1 break;
        proxy_pass http://uat_rest;
        proxy_set_header Host $host;
    }
}

# HTTP -> HTTPS for every UAT hostname
server {
    listen 80;
    server_name __UAT_DOMAIN__ *.__UAT_DOMAIN__;
    return 301 https://$host$request_uri;
}

# Dashboard + API + Socket.IO
server {
    listen 443 ssl http2;
    server_name __UAT_DOMAIN__;

    ssl_certificate     /etc/letsencrypt/live/__UAT_DOMAIN__/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/__UAT_DOMAIN__/privkey.pem;

    root /var/www/restrobomb/client/dist;
    index index.html;

    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header Strict-Transport-Security "max-age=31536000" always;

    location = /robots.txt { return 200 "User-agent: *\nDisallow: /\n"; }
    location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-cache"; }

    location /api/ {
        proxy_pass http://uat_api;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location /socket.io/ {
        proxy_pass http://uat_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}

# Finder PWA + /finder/* (proxied by Node to the brain)
server {
    listen 443 ssl http2;
    server_name finder.__UAT_DOMAIN__;

    ssl_certificate     /etc/letsencrypt/live/__UAT_DOMAIN__/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/__UAT_DOMAIN__/privkey.pem;

    root /var/www/restrobomb/finder-pwa/dist;
    index index.html;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location = /robots.txt { return 200 "User-agent: *\nDisallow: /\n"; }
    location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-cache"; }
    location /finder/ { proxy_pass http://uat_api; proxy_set_header Host $host; }
    location /api/    { proxy_pass http://uat_api; proxy_set_header Host $host; }
}

# Fleet PWA
server {
    listen 443 ssl http2;
    server_name fleet.__UAT_DOMAIN__;

    ssl_certificate     /etc/letsencrypt/live/__UAT_DOMAIN__/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/__UAT_DOMAIN__/privkey.pem;

    root /var/www/restrobomb/fleet-pwa/dist;
    index index.html;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location = /robots.txt { return 200 "User-agent: *\nDisallow: /\n"; }
    location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-cache"; }
    location /api/ { proxy_pass http://uat_api; proxy_set_header Host $host; }
}

# Mailpit — captured outbound mail
server {
    listen 443 ssl http2;
    server_name mail.__UAT_DOMAIN__;

    ssl_certificate     /etc/letsencrypt/live/__UAT_DOMAIN__/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/__UAT_DOMAIN__/privkey.pem;

    add_header X-Robots-Tag "noindex, nofollow" always;
    location / {
        proxy_pass http://127.0.0.1:8025;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}

# Customer PWA — per-restaurant subdomains. Must come last: the regex would
# otherwise shadow finder/fleet/mail.
server {
    listen 443 ssl http2;
    server_name ~^(?!finder\.|fleet\.|mail\.)(?<sub>[a-z0-9][a-z0-9-]*)\.__UAT_DOMAIN_RE__$;

    ssl_certificate     /etc/letsencrypt/live/__UAT_DOMAIN__/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/__UAT_DOMAIN__/privkey.pem;

    root /var/www/restrobomb/customer-pwa/dist;
    index index.html;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location = /robots.txt { return 200 "User-agent: *\nDisallow: /\n"; }
    location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-cache"; }
    location /api/ { proxy_pass http://uat_api; proxy_set_header Host $host; }
    location /socket.io/ {
        proxy_pass http://uat_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```

`__UAT_DOMAIN_RE__` is the dot-escaped form (`uat\.restrobomb\.com`); `__UAT_DOMAIN__` is the plain form. Both are substituted in Task 13.

- [ ] **Step 4: systemd units**

```ini
# deploy/uat/systemd/restrobomb-brain.service
[Unit]
Description=RestroBomb Sling Brain (UAT)
After=network.target mongod.service postgresql.service

[Service]
Type=simple
User=www-data
WorkingDirectory=/var/www/restrobomb/sling-agentic-module
ExecStart=/var/www/restrobomb/sling-agentic-module/.venv-prod/bin/uvicorn src.app:app --host 127.0.0.1 --port 8080
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```ini
# deploy/uat/systemd/postgrest.service
[Unit]
Description=PostgREST (UAT Supabase-REST shim)
After=postgresql.service

[Service]
Type=simple
User=www-data
ExecStart=/usr/local/bin/postgrest /etc/postgrest/postgrest.conf
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```ini
# deploy/uat/systemd/mailpit.service
[Unit]
Description=Mailpit (UAT mail sink)
After=network.target

[Service]
Type=simple
User=www-data
ExecStart=/usr/local/bin/mailpit --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

- [ ] **Step 5: Commit and push the branch**

```bash
git add deploy/uat
git commit -m "feat(uat): server configuration for postgres, postgrest, nginx and systemd"
git push -u origin HEAD
```

---

## Task 7: Finish provisioning the VPS

Everything below runs over SSH on the VPS. Node, npm, nginx, Redis, MongoDB and the repo clone are already in place.

**Files:** none in the repo.

- [ ] **Step 1: Confirm what is already installed**

```bash
node -v && npm -v && nginx -v && redis-cli ping && mongod --version | head -1
ls /var/www/restrobomb && free -h && df -h /
```
Expected: Node v20.x, `PONG`, MongoDB 7.x, the repo present, and the memory and disk figures noted for comparison later.

- [ ] **Step 2: Create the 4 GB swap file**

Builds of four Vite frontends on a box already running two databases will spike past the headroom.

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
sudo sysctl -w vm.swappiness=10
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swappiness.conf
```

- [ ] **Step 3: Verify swap is active**

Run: `free -h`
Expected: the Swap row shows 4.0Gi total.

- [ ] **Step 4: Cap MongoDB's cache and bind it to loopback**

Left at its default, WiredTiger would claim about 3.5 GB of the 8 GB.

```bash
sudo cp /etc/mongod.conf /etc/mongod.conf.bak
sudo tee /etc/mongod.conf >/dev/null <<'EOF'
storage:
  dbPath: /var/lib/mongodb
  wiredTiger:
    engineConfig:
      cacheSizeGB: 2
systemLog:
  destination: file
  logAppend: true
  path: /var/log/mongodb/mongod.log
net:
  port: 27017
  bindIp: 127.0.0.1
processManagement:
  timeZoneInfo: /usr/share/zoneinfo
EOF
sudo systemctl restart mongod
```

- [ ] **Step 5: Verify Mongo is loopback-only with the capped cache**

```bash
sudo ss -ltnp | grep 27017
mongosh --quiet --eval 'db.serverStatus().wiredTiger.cache["maximum bytes configured"]'
```
Expected: bound to `127.0.0.1:27017` only, and `2147483648`.

- [ ] **Step 6: Install the remaining packages**

```bash
sudo apt-get update
sudo apt-get install -y postgresql postgresql-contrib python3-venv python3-pip \
  mongodb-database-tools jq unzip
sudo npm install -g pm2
```

`mongodb-database-tools` supplies `mongodump` and `mongorestore`, which are not part of the server package.

- [ ] **Step 7: Install PostgREST and Mailpit**

```bash
# PostgREST
curl -fsSL -o /tmp/postgrest.tar.xz \
  https://github.com/PostgREST/postgrest/releases/latest/download/postgrest-linux-static-x64.tar.xz
sudo tar -xJf /tmp/postgrest.tar.xz -C /usr/local/bin postgrest
sudo chmod +x /usr/local/bin/postgrest
postgrest --version

# Mailpit
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/axllent/mailpit/develop/install.sh)"
mailpit version
```

If the PostgREST asset name has changed, list the release assets with
`curl -s https://api.github.com/repos/PostgREST/postgrest/releases/latest | jq -r '.assets[].name'`
and use the `linux-static-x64` tarball.

- [ ] **Step 8: Configure the firewall**

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
sudo ufw status verbose
```
Expected: only 22, 80 and 443 allowed.

- [ ] **Step 9: Verify nothing else is publicly listening**

Run: `sudo ss -ltnp | grep -v '127.0.0.1\|::1'`
Expected: only sshd and nginx.

---

## Task 8: PostgreSQL, the Supabase shim, and PostgREST

- [ ] **Step 1: Generate the two Postgres secrets and record them**

```bash
PGREST_DB_PASSWORD=$(openssl rand -hex 24)
PGREST_JWT_SECRET=$(openssl rand -hex 32)
echo "PGREST_DB_PASSWORD=$PGREST_DB_PASSWORD"
echo "PGREST_JWT_SECRET=$PGREST_JWT_SECRET"
```
Copy both into your password manager now — later steps need them.

- [ ] **Step 2: Create the database and the app role**

```bash
sudo -u postgres psql -c "CREATE DATABASE restrobomb_uat;"
sudo -u postgres psql -c "CREATE ROLE brain LOGIN PASSWORD '$PGREST_DB_PASSWORD';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE restrobomb_uat TO brain;"
sudo -u postgres psql -d restrobomb_uat -c "GRANT ALL ON SCHEMA public TO brain;"
```

- [ ] **Step 3: Tune Postgres for an 8 GB box shared with Mongo**

```bash
PGCONF=$(sudo -u postgres psql -tA -c 'SHOW config_file')
sudo tee -a "$PGCONF" >/dev/null <<'EOF'

# UAT sizing — this box also runs MongoDB (2 GB cache), the brain and Node.
shared_buffers = 512MB
effective_cache_size = 1536MB
work_mem = 8MB
maintenance_work_mem = 128MB
max_connections = 60
listen_addresses = '127.0.0.1'
EOF
sudo systemctl restart postgresql
```

- [ ] **Step 4: Apply the bootstrap**

```bash
cd /var/www/restrobomb
sed "s|__PGREST_DB_PASSWORD__|$PGREST_DB_PASSWORD|g" deploy/uat/postgres-bootstrap.sql \
  | sudo -u postgres psql -d restrobomb_uat -v ON_ERROR_STOP=1 -f -
```
Expected: no errors, `CREATE FUNCTION` and `GRANT` lines echoed.

- [ ] **Step 5: Verify the shim**

```bash
sudo -u postgres psql -d restrobomb_uat -c "SELECT auth.jwt();"
sudo -u postgres psql -d restrobomb_uat -c "\du" | grep -E 'anon|authenticated|service_role|authenticator'
```
Expected: `auth.jwt()` returns `{}`, and all four roles exist.

- [ ] **Step 6: Apply the brain migrations in order**

`0007_training_aggregates.sql` has a four-digit prefix where every other file has five, so a plain sort puts it last. That is harmless — it only creates aggregates over tables built in `00005` — but the ordering is explicit here so it is not a surprise.

```bash
cd /var/www/restrobomb/sling-agentic-module/supabase/migrations
for f in $(ls *.sql | sort); do
  echo "==> $f"
  sudo -u postgres psql -d restrobomb_uat -v ON_ERROR_STOP=1 -q -f "$f" || {
    echo "FAILED on $f"; break; }
done
```

- [ ] **Step 7: Verify the schema landed**

```bash
sudo -u postgres psql -d restrobomb_uat -c "\dt" | head -30
sudo -u postgres psql -d restrobomb_uat -tA -c \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"
```
Expected: a non-zero count, including `finder_events`, `customer_profiles` and `menu_doctor_reports`.

If a migration failed on a Supabase-only construct not covered by the bootstrap (for example `storage.` or `extensions.`), note the file, skip it, and continue — then record the skip in `docs/RUNBOOK-uat-environment.md` in Task 15.

- [ ] **Step 8: Install and start PostgREST**

```bash
sudo mkdir -p /etc/postgrest
sudo sed -e "s|__PGREST_DB_PASSWORD__|$PGREST_DB_PASSWORD|g" \
         -e "s|__PGREST_JWT_SECRET__|$PGREST_JWT_SECRET|g" \
  /var/www/restrobomb/deploy/uat/postgrest.conf | sudo tee /etc/postgrest/postgrest.conf >/dev/null
sudo chmod 600 /etc/postgrest/postgrest.conf
sudo chown www-data:www-data /etc/postgrest/postgrest.conf

sudo cp /var/www/restrobomb/deploy/uat/systemd/postgrest.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now postgrest
sudo systemctl status postgrest --no-pager | head -5
```

- [ ] **Step 9: Verify PostgREST answers**

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/
```
Expected: `200`.

- [ ] **Step 10: Mint the service-role JWT**

```bash
node -e '
const c=require("crypto");
const b=(o)=>Buffer.from(JSON.stringify(o)).toString("base64url");
const h=b({alg:"HS256",typ:"JWT"});
const p=b({role:"service_role",iss:"uat",iat:Math.floor(Date.now()/1000),
           exp:Math.floor(Date.now()/1000)+60*60*24*3650});
const s=c.createHmac("sha256",process.argv[1]).update(h+"."+p).digest("base64url");
console.log(h+"."+p+"."+s);
' "$PGREST_JWT_SECRET"
```
Record the output as `UAT_SUPABASE_SERVICE_KEY`.

- [ ] **Step 11: Start Mailpit**

```bash
sudo cp /var/www/restrobomb/deploy/uat/systemd/mailpit.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mailpit
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8025/
```
Expected: `200`.

---

## Task 9: Environment files

- [ ] **Step 1: Generate the remaining UAT secrets**

```bash
echo "JWT_SECRET=$(openssl rand -hex 32)"
echo "PAYMENT_ENCRYPTION_KEY=$(openssl rand -hex 32)"   # exactly 64 hex chars
echo "SUPERADMIN_PASSWORD=$(openssl rand -base64 18)"
cd /var/www/restrobomb/server && npx web-push generate-vapid-keys
```

`PAYMENT_ENCRYPTION_KEY` must differ from prod's — that is what makes any encrypted secret the sanitizer misses undecryptable rather than functional.

- [ ] **Step 2: Write `server/.env`**

Substitute every `<...>` with a real value. `PROD_READONLY_URI` is the Atlas **read-only** user created in the prerequisites, and it is the single credential on this box that touches production.

```bash
sudo -u www-data tee /var/www/restrobomb/server/.env >/dev/null <<'EOF'
NODE_ENV=production
APP_ENV=uat
PORT=8000

MONGODB_URI=mongodb://127.0.0.1:27017/restrobomb_uat
PROD_READONLY_URI=<atlas-readonly-uri>
REDIS_URL=redis://127.0.0.1:6379

JWT_SECRET=<generated>
JWT_EXPIRES_IN=7d
PAYMENT_ENCRYPTION_KEY=<generated-64-hex>

CLIENT_URL=https://uat.restrobomb.com
LOGIN_URL=https://uat.restrobomb.com
PWA_URL=https://uat.restrobomb.com
PWA_DOMAIN=uat.restrobomb.com

SUPERADMIN_USERNAME=uat_admin
SUPERADMIN_PASSWORD=<generated>

# Safety: no crons, no WhatsApp socket. Both flags already exist in server.js.
DISABLE_CRONS=true
WHATSAPP_DISABLE_BOOT=1

# Mail is captured by Mailpit, never delivered.
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@uat.restrobomb.com

VAPID_PUBLIC_KEY=<generated>
VAPID_PRIVATE_KEY=<generated>
VAPID_EMAIL=mailto:noreply@uat.restrobomb.com

# UAT's own bucket. Without this, test uploads land in the production bucket.
DO_SPACES_BUCKET=restrobomb-uat
DO_SPACES_ENDPOINT=<uat-spaces-endpoint>
DO_SPACES_KEY=<uat-spaces-key>
DO_SPACES_SECRET=<uat-spaces-secret>
DO_SPACES_CDN_URL=<uat-spaces-cdn>

BRAIN_URL=http://127.0.0.1:8080
CLAUDE_API_KEY=<uat-anthropic-key>
CLAUDE_DAILY_MAX_CALLS=200
TRUST_PROXY_HOPS=1
EOF
sudo chmod 600 /var/www/restrobomb/server/.env
```

- [ ] **Step 3: Write `sling-agentic-module/.env`**

The brain reads `.env` from its working directory via pydantic-settings — **not** from `os.environ` — so values must live in this file.

```bash
sudo -u www-data tee /var/www/restrobomb/sling-agentic-module/.env >/dev/null <<'EOF'
MONGODB_URI=mongodb://127.0.0.1:27017/restrobomb_uat
DATABASE_URL=postgresql://brain:<pgrest-db-password>@127.0.0.1:5432/restrobomb_uat
REDIS_URL=redis://127.0.0.1:6379

SUPABASE_URL=http://127.0.0.1:8001
SUPABASE_SERVICE_KEY=<service-role-jwt-from-task-8>

ANTHROPIC_API_KEY=<uat-anthropic-key>
PRIMARY_MODEL=claude-haiku-4-5-20251001
LLM_SESSION_BUDGET_USD=1.0

FINDER_ANALYTICS_STORE=mongo
NODE_INTERNAL_URL=http://127.0.0.1:8000
BRAIN_HOST=127.0.0.1
BRAIN_PORT=8080
EOF
sudo chmod 600 /var/www/restrobomb/sling-agentic-module/.env
```

- [ ] **Step 4: Write the four frontend env files**

```bash
cd /var/www/restrobomb

sudo -u www-data tee client/.env.production >/dev/null <<'EOF'
VITE_API_BASE_URL=https://uat.restrobomb.com/api/v1
VITE_SOCKET_URL=https://uat.restrobomb.com
VITE_PWA_URL=https://uat.restrobomb.com
VITE_CUSTOMER_PWA_URL=https://uat.restrobomb.com
VITE_APP_ENV=uat
VITE_VAPID_PUBLIC_KEY=<generated>
EOF

sudo -u www-data tee customer-pwa/.env.production >/dev/null <<'EOF'
VITE_API_BASE_URL=https://uat.restrobomb.com/api/v1
VITE_SOCKET_URL=https://uat.restrobomb.com
VITE_VAPID_PUBLIC_KEY=<generated>
EOF

sudo -u www-data tee fleet-pwa/.env.production >/dev/null <<'EOF'
VITE_API_BASE_URL=https://uat.restrobomb.com/api/v1
VITE_SOCKET_URL=https://uat.restrobomb.com
EOF

sudo -u www-data tee finder-pwa/.env.production >/dev/null <<'EOF'
VITE_FINDER_API=https://finder.uat.restrobomb.com
VITE_SOCKET_URL=https://finder.uat.restrobomb.com
VITE_SUPABASE_URL=http://127.0.0.1:8001
VITE_SUPABASE_ANON_KEY=unused-on-uat
EOF
```

- [ ] **Step 5: Verify no env file is world-readable**

Run: `ls -l /var/www/restrobomb/server/.env /var/www/restrobomb/sling-agentic-module/.env`
Expected: mode `-rw-------`, owner `www-data`.

---

## Task 10: Install, build, and start the services

- [ ] **Step 1: Pull the branch containing Tasks 1–6**

```bash
cd /var/www/restrobomb
sudo -u www-data git fetch origin
sudo -u www-data git checkout <branch-from-task-6>
sudo -u www-data git pull --ff-only
```

- [ ] **Step 2: Install Node dependencies**

```bash
cd /var/www/restrobomb
for d in server client customer-pwa fleet-pwa finder-pwa; do
  echo "==> $d"; (cd $d && sudo -u www-data npm ci)
done
```

- [ ] **Step 3: Build the frontends sequentially**

Parallel builds will exhaust the 8 GB. Sequential with a 2 GB heap cap keeps each within budget.

```bash
cd /var/www/restrobomb
for d in client customer-pwa fleet-pwa finder-pwa; do
  echo "==> building $d"
  (cd $d && sudo -u www-data env NODE_OPTIONS=--max-old-space-size=2048 npm run build)
done
```

- [ ] **Step 4: Verify each build produced a bundle**

```bash
for d in client customer-pwa fleet-pwa finder-pwa; do
  echo -n "$d: "; ls /var/www/restrobomb/$d/dist/index.html >/dev/null 2>&1 && echo ok || echo MISSING
done
```
Expected: `ok` four times.

- [ ] **Step 5: Create the brain virtualenv and install**

```bash
cd /var/www/restrobomb/sling-agentic-module
sudo -u www-data python3 -m venv .venv-prod
sudo -u www-data .venv-prod/bin/pip install --upgrade pip
sudo -u www-data .venv-prod/bin/pip install -r requirements.txt
```

- [ ] **Step 6: Start the brain**

```bash
sudo cp /var/www/restrobomb/deploy/uat/systemd/restrobomb-brain.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now restrobomb-brain
sleep 5
sudo journalctl -u restrobomb-brain -n 30 --no-pager
```
Expected: `Application startup complete`, plus `agent_graph_built` and `brain_agent_ready`.

- [ ] **Step 7: Verify the brain**

```bash
curl -s http://127.0.0.1:8080/healthz
curl -s http://127.0.0.1:8080/finder/healthz
```
Expected: healthy JSON from both.

- [ ] **Step 8: Start the Node API under PM2**

```bash
cd /var/www/restrobomb/server
sudo -u www-data pm2 start server.js --name restrobomb-uat --update-env
sudo -u www-data pm2 save
sudo pm2 startup systemd -u www-data --hp /var/www
```

- [ ] **Step 9: Verify the API and the boot guard**

```bash
curl -s http://127.0.0.1:8000/api/v1/health
sudo -u www-data pm2 logs restrobomb-uat --lines 30 --nostream
```
Expected: a healthy JSON body, and no `UAT refuses a non-loopback MONGODB_URI` in the logs. Seeing that error means `MONGODB_URI` in `server/.env` is wrong — fix it rather than removing the guard.

---

## Task 11: First data load

- [ ] **Step 1: Confirm the Atlas read-only user works from this box**

```bash
cd /var/www/restrobomb/server
set -a && source .env && set +a
mongosh "$PROD_READONLY_URI" --quiet --eval 'db.getMongo().getDBNames().length'
```
Expected: a number. `MongoServerSelectionError` means the VPS IP is not on the Atlas access list.

- [ ] **Step 2: Confirm the read-only user cannot write**

```bash
mongosh "$PROD_READONLY_URI" --quiet --eval \
  'try { db.uat_write_probe.insertOne({x:1}); print("WRITABLE - STOP") } catch(e) { print("read-only ok") }'
```
Expected: `read-only ok`. If it prints `WRITABLE - STOP`, halt and fix the Atlas role before going further.

- [ ] **Step 3: Run the first refresh, including tier B**

```bash
cd /var/www/restrobomb
sudo -u www-data env $(grep -v '^#' server/.env | xargs) \
  ./tools/uat/refresh-uat-data.sh --tier-b --force
```
Expected: per-collection dump lines, restore output, then `sanitized { customers: N, ... }`.

Any `WARNING unclassified models` line names models added since Task 3 that were **not** copied. Add them to `tools/uat/collections.js` and re-run.

- [ ] **Step 4: Verify the data landed and the window held**

```bash
mongosh mongodb://127.0.0.1:27017/restrobomb_uat --quiet --eval '
  print("restaurants: " + db.restaurants.countDocuments());
  print("menuitems:   " + db.menuitems.countDocuments());
  print("orders:      " + db.orders.countDocuments());
  print("finder:      " + db.finderrestaurants.countDocuments());
  const oldest = db.orders.find().sort({createdAt:1}).limit(1).toArray()[0];
  print("oldest order: " + (oldest ? oldest.createdAt : "none"));
'
```
Expected: non-zero restaurants, menu items and orders; the oldest order within the last 10 days.

- [ ] **Step 5: Verify the sanitizer actually fired**

```bash
mongosh mongodb://127.0.0.1:27017/restrobomb_uat --quiet --eval '
  const c = db.customers.findOne();
  print("phone: " + (c && c.phone));
  print("leaked real phones: " + db.customers.countDocuments({phone:{$not:/^\+9199999/}}));
  print("push subs (want 0): " + db.pushsubscriptions.countDocuments());
  print("whatsapp auth (want 0): " + db.whatsappauthstates.countDocuments());
  print("live agent tokens (want 0): " + db.restaurants.countDocuments({printAgentToken:{$ne:null}}));
'
```
Expected: the sample phone matches `+9199999…`, and the three counts are all `0`. **Any non-zero count here is a stop-and-fix.**

- [ ] **Step 6: Seed the UAT superadmin**

```bash
cd /var/www/restrobomb/server
sudo -u www-data env $(grep -v '^#' .env | xargs) npm run seed
```

- [ ] **Step 7: Restart Node so it sees the restored data**

```bash
sudo -u www-data pm2 reload restrobomb-uat --update-env
curl -s http://127.0.0.1:8000/api/v1/health
```

---

## Task 12: DNS move to Cloudflare and the wildcard certificate

The nameserver change is the only step with production exposure. The sequence below verifies against Cloudflare's nameservers **before** anything changes at GoDaddy, so a mistake is caught while it is still harmless.

- [ ] **Step 1: Export the current GoDaddy zone**

In the GoDaddy DNS panel, export the zone file. Save it in the repo as the rollback reference:

```bash
mkdir -p docs/dns
# copy the exported file to docs/dns/restrobomb.com-godaddy-2026-08-06.zone
git add docs/dns/ && git commit -m "docs(dns): GoDaddy zone export before the Cloudflare move"
```

- [ ] **Step 2: Create the Cloudflare zone and import**

Add `restrobomb.com` to Cloudflare (Free plan). Let the scanner import, then note the two assigned nameservers.

- [ ] **Step 3: Diff the imported records against the export**

Compare record by record. The importer reliably misses some entries, and a missed `MX` does not error — mail simply stops.

Check specifically: every `MX`, the SPF `TXT`, every DKIM `CNAME` or `TXT`, the DMARC `TXT`, and any domain-verification `TXT` (Google, Meta, payment gateways). Add anything absent by hand.

- [ ] **Step 4: Set every record to DNS-only**

Every record must show a **grey** cloud, not orange. The proxy changes TLS termination and imposes a 100-second timeout, which would break Socket.IO and the brain's SSE streams.

- [ ] **Step 5: Add the UAT records**

```
A     uat        <VPS_IP>    DNS-only
A     *.uat      <VPS_IP>    DNS-only
```

- [ ] **Step 6: Verify against Cloudflare's nameservers before switching**

```bash
CF_NS=<cloudflare-ns-1>
for r in "" www app uat "*.uat"; do
  echo "--- ${r:-@}"
  dig +short @$CF_NS "${r:+$r.}restrobomb.com" A
done
dig +short @$CF_NS restrobomb.com MX
dig +short @$CF_NS restrobomb.com TXT
```
Expected: identical answers to the GoDaddy export for existing records, plus the new `uat` records. **Do not proceed until this matches.**

- [ ] **Step 7: Switch nameservers at GoDaddy**

Point `restrobomb.com` at the two Cloudflare nameservers. Leave the GoDaddy zone records populated — for at least two weeks they serve stale resolvers correctly and give you an instant rollback.

- [ ] **Step 8: Confirm propagation and that prod still resolves**

```bash
dig +short NS restrobomb.com
dig +short app.restrobomb.com A
dig +short uat.restrobomb.com A
dig +short restrobomb.com MX
curl -s -o /dev/null -w '%{http_code}\n' https://app.restrobomb.com
```
Expected: Cloudflare nameservers; `app` resolving to the **prod** IP and still returning 200; `uat` resolving to the VPS; MX unchanged.

- [ ] **Step 9: Issue the wildcard certificate**

```bash
sudo apt-get install -y certbot python3-certbot-dns-cloudflare
sudo mkdir -p /etc/letsencrypt
printf 'dns_cloudflare_api_token = %s\n' '<zone-scoped-token>' \
  | sudo tee /etc/letsencrypt/cloudflare.ini >/dev/null
sudo chmod 600 /etc/letsencrypt/cloudflare.ini

sudo certbot certonly \
  --dns-cloudflare \
  --dns-cloudflare-credentials /etc/letsencrypt/cloudflare.ini \
  --dns-cloudflare-propagation-seconds 30 \
  -d uat.restrobomb.com -d '*.uat.restrobomb.com' \
  --agree-tos -m <your-email> --non-interactive
```

- [ ] **Step 10: Verify the certificate and its renewal**

```bash
sudo certbot certificates | grep -A3 uat.restrobomb.com
sudo certbot renew --dry-run
```
Expected: both names on one certificate, and the dry run succeeding.

---

## Task 13: nginx vhosts

- [ ] **Step 1: Install the config with substitutions**

```bash
cd /var/www/restrobomb
sudo sed -e 's|__UAT_DOMAIN_RE__|uat\\.restrobomb\\.com|g' \
         -e 's|__UAT_DOMAIN__|uat.restrobomb.com|g' \
  deploy/uat/nginx-uat.conf | sudo tee /etc/nginx/sites-available/uat >/dev/null
sudo ln -sf /etc/nginx/sites-available/uat /etc/nginx/sites-enabled/uat
sudo rm -f /etc/nginx/sites-enabled/default
```

- [ ] **Step 2: Test and reload**

```bash
sudo nginx -t && sudo systemctl reload nginx
```
Expected: `syntax is ok`, `test is successful`.

If it complains the PCRE build lacks lookahead support, replace the customer-PWA
`server_name` regex with `~^(?<sub>[a-z0-9][a-z0-9-]*)\.uat\.restrobomb\.com$`
and move that block **last**, relying on nginx preferring the exact
`finder.`/`fleet.`/`mail.` names over the regex.

- [ ] **Step 3: Verify all five hostnames over HTTPS**

```bash
for h in uat finder.uat fleet.uat mail.uat; do
  echo -n "$h: "; curl -s -o /dev/null -w '%{http_code}\n' "https://$h.restrobomb.com"
done
echo -n "pwa subdomain: "
curl -s -o /dev/null -w '%{http_code}\n' https://demo.uat.restrobomb.com
```
Expected: `200` for all five.

- [ ] **Step 4: Verify the API, socket and noindex header through nginx**

```bash
curl -s https://uat.restrobomb.com/api/v1/health
curl -s -I https://uat.restrobomb.com | grep -i x-robots-tag
curl -s https://uat.restrobomb.com/robots.txt
curl -s -o /dev/null -w '%{http_code}\n' \
  'https://uat.restrobomb.com/socket.io/?EIO=4&transport=polling'
```
Expected: healthy JSON; `X-Robots-Tag: noindex, nofollow`; a disallow-all robots.txt; and `200` from the socket handshake.

- [ ] **Step 5: Log in and confirm the badge**

Open `https://uat.restrobomb.com` in a browser, sign in as `uat_admin`, and confirm the amber `UAT` chip is visible and a replicated restaurant loads.

- [ ] **Step 6: Confirm mail is captured, not sent**

Trigger any email from the dashboard (for example resending staff credentials), then open `https://mail.uat.restrobomb.com`.
Expected: the message appears in Mailpit and no mail leaves the box.

---

## Task 14: Deploy automation

**Files:**
- Create: `tools/uat/smoke-uat.sh`
- Create: `tools/uat/deploy-uat.sh`
- Create: `tools/uat/migrations.list`
- Create: `deploy/uat/systemd/uat-deploy-poll.service`
- Create: `deploy/uat/systemd/uat-deploy-poll.timer`

**Interfaces:**
- Consumes: `refresh-uat-data.sh` from Task 5.
- Produces: `deploy-uat.sh <branch> [--skip-data]`, exit 0 on success, non-zero after a rollback.

- [ ] **Step 1: Write the smoke script**

```bash
#!/usr/bin/env bash
# tools/uat/smoke-uat.sh — fail fast if the box is not serving.
set -uo pipefail

fail=0
check() {
  local label="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    echo "ok   $label"
  else
    echo "FAIL $label (got '$actual', want '$expected')"; fail=1
  fi
}

check "node api"    "200" "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/api/v1/health)"
check "brain"       "200" "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz)"
check "finder"      "200" "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/finder/healthz)"
check "postgrest"   "200" "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/)"
check "dashboard"   "200" "$(curl -s -o /dev/null -w '%{http_code}' https://uat.restrobomb.com)"
check "customer pwa" "200" "$(curl -s -o /dev/null -w '%{http_code}' https://demo.uat.restrobomb.com)"

restaurants=$(mongosh mongodb://127.0.0.1:27017/restrobomb_uat --quiet \
  --eval 'db.restaurants.countDocuments()' 2>/dev/null || echo 0)
[ "${restaurants:-0}" -gt 0 ] && echo "ok   data ($restaurants restaurants)" \
  || { echo "FAIL data (0 restaurants)"; fail=1; }

leaked=$(mongosh mongodb://127.0.0.1:27017/restrobomb_uat --quiet \
  --eval 'db.customers.countDocuments({phone:{$not:/^\+9199999/}})' 2>/dev/null || echo -1)
[ "${leaked:-1}" = "0" ] && echo "ok   sanitized" \
  || { echo "FAIL sanitized ($leaked unsanitized phones)"; fail=1; }

exit $fail
```

- [ ] **Step 2: Verify the smoke script passes right now**

```bash
chmod +x tools/uat/smoke-uat.sh
./tools/uat/smoke-uat.sh
```
Expected: eight `ok` lines, exit 0.

- [ ] **Step 3: Write the deploy script**

```bash
#!/usr/bin/env bash
# tools/uat/deploy-uat.sh <branch> [--skip-data]
set -uo pipefail

REPO=/var/www/restrobomb
LOCK=/var/tmp/uat-deploy.lock
BRANCH="${1:-main}"
SKIP_DATA=false
[ "${2:-}" = "--skip-data" ] && SKIP_DATA=true

exec 9>"$LOCK"
flock -n 9 || { echo "another deploy is running"; exit 0; }

cd "$REPO"
set -a && source server/.env && set +a
[ "${APP_ENV:-}" = "uat" ] || { echo "refusing: APP_ENV is not uat"; exit 1; }

PREVIOUS=$(git rev-parse HEAD)
echo "==> deploying $BRANCH (rollback point $PREVIOUS)"

build() {
  git fetch origin --quiet
  git checkout "$BRANCH" --quiet
  git reset --hard "origin/$BRANCH" --quiet

  for d in server client customer-pwa fleet-pwa finder-pwa; do
    (cd "$d" && npm ci --silent) || return 1
  done
  for d in client customer-pwa fleet-pwa finder-pwa; do
    echo "  building $d"
    (cd "$d" && NODE_OPTIONS=--max-old-space-size=2048 npm run build) || return 1
  done

  if ! git diff --quiet "$PREVIOUS" HEAD -- sling-agentic-module/requirements.txt; then
    echo "  brain deps changed"
    sling-agentic-module/.venv-prod/bin/pip install -q \
      -r sling-agentic-module/requirements.txt || return 1
  fi
  return 0
}

if ! build; then
  echo "BUILD FAILED — rolling back to $PREVIOUS"
  git reset --hard "$PREVIOUS" --quiet
  build || echo "rollback build also failed — manual intervention needed"
  exit 1
fi

if [ "$SKIP_DATA" = false ]; then
  ./tools/uat/refresh-uat-data.sh || echo "WARNING: data refresh failed, continuing with existing data"
fi

# Migrations run after the refresh, every time. The replica arrives already
# migrated (it came from prod), so this only matters for a migration that is not
# yet on prod — which is exactly the case UAT exists to catch. Every script in
# the list is idempotent by contract, so re-running needs no state tracking.
if [ -f tools/uat/migrations.list ]; then
  while read -r script; do
    [ -z "$script" ] || [ "${script#\#}" != "$script" ] && continue
    echo "  migration: $script"
    (cd server && node "$script") || echo "  WARNING: $script failed"
  done < tools/uat/migrations.list
fi

pm2 reload restrobomb-uat --update-env
systemctl restart restrobomb-brain
sleep 8

if ./tools/uat/smoke-uat.sh; then
  echo "==> deployed $(git rev-parse --short HEAD)"
  exit 0
fi

echo "SMOKE FAILED — rolling back to $PREVIOUS"
git reset --hard "$PREVIOUS" --quiet
build
pm2 reload restrobomb-uat --update-env
systemctl restart restrobomb-brain
exit 1
```

- [ ] **Step 4: Write the migration list**

The deploy runs these after every data refresh. Paths are relative to `server/`.
Add a line whenever a new migration script lands; the contract is that each is
idempotent.

```
# tools/uat/migrations.list
src/scripts/migrate-printer-types.js
src/scripts/migrate-print-agents.js
src/scripts/migrate-order-external-index.js
src/scripts/migrate-service-model.js
```

- [ ] **Step 5: Write the poller units**

```ini
# deploy/uat/systemd/uat-deploy-poll.service
[Unit]
Description=Deploy UAT when origin/main moves

[Service]
Type=oneshot
User=www-data
WorkingDirectory=/var/www/restrobomb
ExecStart=/bin/bash -c 'cd /var/www/restrobomb && git fetch origin main --quiet && \
  [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ] && \
  ./tools/uat/deploy-uat.sh main || true'
```

```ini
# deploy/uat/systemd/uat-deploy-poll.timer
[Unit]
Description=Poll origin/main every two minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
AccuracySec=30s

[Install]
WantedBy=timers.target
```

- [ ] **Step 6: Give www-data the two privileged commands the deploy needs**

```bash
echo 'www-data ALL=(root) NOPASSWD: /bin/systemctl restart restrobomb-brain, /bin/systemctl reload nginx' \
  | sudo tee /etc/sudoers.d/uat-deploy >/dev/null
sudo chmod 440 /etc/sudoers.d/uat-deploy
sudo visudo -c
```

Then change the two `systemctl` lines in `deploy-uat.sh` to `sudo systemctl …`.

- [ ] **Step 7: Test the deploy script by hand before automating it**

```bash
chmod +x tools/uat/deploy-uat.sh
sudo -u www-data ./tools/uat/deploy-uat.sh <branch-from-task-6> --skip-data
```
Expected: build output, then `==> deployed <sha>`, exit 0.

- [ ] **Step 8: Verify rollback on a deliberately broken commit**

On the Mac, commit a syntax error to a throwaway branch and push it. On the VPS:

```bash
sudo -u www-data ./tools/uat/deploy-uat.sh <broken-branch> --skip-data
git rev-parse --short HEAD
./tools/uat/smoke-uat.sh
```
Expected: `BUILD FAILED — rolling back`, exit 1, HEAD back at the previous SHA, and the smoke script passing. Delete the throwaway branch afterwards.

- [ ] **Step 9: Enable the poller**

```bash
sudo cp /var/www/restrobomb/deploy/uat/systemd/uat-deploy-poll.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now uat-deploy-poll.timer
systemctl list-timers uat-deploy-poll --no-pager
```

- [ ] **Step 10: Verify an end-to-end auto-deploy**

Merge or push a trivial commit to `main`, then watch:

```bash
journalctl -u uat-deploy-poll -f
```
Expected: within ~5 minutes, a deploy runs and the new SHA is live at `https://uat.restrobomb.com`.

- [ ] **Step 11: Commit**

```bash
git add tools/uat/smoke-uat.sh tools/uat/deploy-uat.sh tools/uat/migrations.list \
  deploy/uat/systemd/uat-deploy-poll.*
git commit -m "feat(uat): auto-deploy poller with smoke gate and rollback"
```

---

## Task 15: Acceptance harness and runbook

**Files:**
- Create: `e2e/.env.e2e.uat`
- Create: `docs/RUNBOOK-uat-environment.md`

- [ ] **Step 1: Write the Playwright environment file**

```bash
# e2e/.env.e2e.uat
E2E_BASE_URL_DASHBOARD=https://uat.restrobomb.com
E2E_BASE_URL_PWA=https://demo.uat.restrobomb.com
E2E_API_BASE_URL=https://uat.restrobomb.com/api/v1
```

- [ ] **Step 2: Run the suite against UAT from the Mac**

```bash
cd e2e && cp .env.e2e.uat .env.e2e && npm test
```
Expected: the suite runs to completion. Record which specs fail and why — some will need UAT-specific fixtures, and that is expected on the first run rather than a defect in this plan.

- [ ] **Step 3: Write the runbook**

Create `docs/RUNBOOK-uat-environment.md` covering: the service and port table from the spec; where each `.env` lives; how to refresh data manually (`refresh-uat-data.sh --tier-b --force`); how to deploy a feature branch by hand (`deploy-uat.sh <branch>`); how to deploy during a demo (`--skip-data`); how to read Mailpit; the UAT superadmin credential location; any migration skipped in Task 8 Step 7 and why; and the rebuild-from-scratch pointer to this plan.

- [ ] **Step 4: Commit and push**

```bash
git add e2e/.env.e2e.uat docs/RUNBOOK-uat-environment.md
git commit -m "docs(uat): acceptance harness config and operations runbook"
git push
```

---

## Post-completion verification

Run every check and confirm each before calling the environment done:

- [ ] `./tools/uat/smoke-uat.sh` exits 0
- [ ] `https://uat.restrobomb.com` serves the dashboard with the UAT badge, and login works
- [ ] `https://app.restrobomb.com` (production) still returns 200, and prod MX still resolves
- [ ] `db.customers.countDocuments({phone:{$not:/^\+9199999/}})` returns 0
- [ ] `pushsubscriptions`, `whatsappauthstates` and live `printAgentToken` counts are all 0
- [ ] `sudo ss -ltnp | grep -v '127.0.0.1\|::1'` lists only sshd and nginx
- [ ] `sudo -u www-data pm2 logs restrobomb-uat --nostream | grep -i cron` shows no cron started
- [ ] A push to `main` reaches UAT within five minutes
- [ ] `sudo certbot renew --dry-run` succeeds
- [ ] `free -h` shows headroom under steady load
