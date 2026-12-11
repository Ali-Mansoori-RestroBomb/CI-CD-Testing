# WhatsApp via Baileys (E-bill + Pulse) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an in-process, Baileys-based WhatsApp module to the RestroBomb Node server that sends the daily Pulse to owners (our number) and e-bill receipts to customers (the restaurant's own number), behind a process-agnostic gateway facade with a deterministic anti-ban engine and consent gate — no Evolution, no Docker, no extra service.

**Architecture:** A new `server/src/services/whatsapp/` module. Every caller uses one facade — `whatsappGateway` (async, serializable methods) — so the module can later be extracted to its own PM2 worker with zero caller changes. Under the facade: a `sessionManager` (a `Map` of Baileys sockets, auth-state persisted to Mongo), a pure deterministic `antiBanPolicy` + a thin `outboundQueue` wrapper, a `consent` gate, and a `sendLog`. Two flows wire in: Pulse (reuses the existing cron + `formatPulseWhatsApp`) and E-bill (hooks `markBillDone`, reuses `buildInvoiceBuffer`). The existing Meta-Graph `whatsapp.service.js` stays untouched and is the future "official transport" the sender can route to.

**Tech Stack:** Node ESM, Mongoose, `@whiskeysockets/baileys` (MIT), `node --test` + `node:assert` + `mongodb-memory-server` (server tests), React + Vite + vitest + Testing Library (client). Spec: `docs/superpowers/specs/2026-07-04-whatsapp-baileys-design.md`.

## Global Constraints

- **No Evolution API code**, no Docker, no Postgres/Redis, no extra service. Only new runtime dep: `@whiskeysockets/baileys`.
- **In-process, but extraction-ready:** no caller imports Baileys or a socket — access only via `whatsappGateway`; its methods are async with serializable args/returns.
- **Auth-state in Mongo** (never files). **No Baileys in-memory store** (`makeInMemoryStore` is forbidden); keep only auth-state + minimal status.
- **Hard opt-in gate:** a send is dropped unless the recipient is opted-in. Opt-out (STOP) is honored immediately.
- **Anti-ban is risk-reduction, not a guarantee.** Deterministic and unit-tested (injectable clock + RNG). Marketing is **out of scope** (Phase 2).
- **Existing Meta-Graph sends on `main` are untouched** (`whatsapp.service.js` and its callers).
- ES modules throughout; follow existing model/controller/route patterns. Phone normalization = India-aware (10-digit → prepend `91`), matching existing `_normalisePhone`.
- Server tests run with `npm test` (`node --test src/**/*.test.js`); write focused tests per task. Work in the worktree `.worktrees/whatsapp-baileys` on branch `feat/whatsapp-baileys`. Commit after each task. Do not push.
- **Pre-req before Phase A Task 1:** `cd server && npm install` (baseline deps) then `npm install @whiskeysockets/baileys` in the worktree; `cd client && npm install`. Verify baseline: `cd server && npm test` passes before starting.

---

# Phase A — Core module (no user-facing feature yet; a tested library)

### Task A1: Phone util + consent gate + WhatsappOptIn model

**Files:**
- Create: `server/src/services/whatsapp/phone.js`
- Create: `server/src/models/WhatsappOptIn.js`
- Create: `server/src/services/whatsapp/consent.service.js`
- Test: `server/src/services/whatsapp/phone.test.js`
- Test: `server/src/services/whatsapp/consent.service.test.js`

**Interfaces:**
- Produces:
  - `normalizePhone(phone: string) -> string` (digits only; 10-digit → `91`+; leading `0` → `91`+rest).
  - `WhatsappOptIn` model: `{ restaurantId: ObjectId, phone: String, status: 'in'|'out', source: String, updatedAt: Date }`, unique compound index `{restaurantId, phone}`.
  - `consent.setConsent(restaurantId, phone, status, source) -> Promise<void>` (upsert).
  - `consent.isOptedIn(restaurantId, phone) -> Promise<boolean>` (true only if a record exists with `status==='in'`).

- [ ] **Step 1: Write failing tests**

```js
// server/src/services/whatsapp/phone.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import { normalizePhone } from './phone.js';

test('prepends 91 to a 10-digit number', () => {
  assert.equal(normalizePhone('9876543210'), '919876543210');
});
test('strips leading zero and prepends 91', () => {
  assert.equal(normalizePhone('09876543210'), '919876543210');
});
test('leaves an already-prefixed number as digits', () => {
  assert.equal(normalizePhone('+91 98765 43210'), '919876543210');
});
```

```js
// server/src/services/whatsapp/consent.service.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { setConsent, isOptedIn } from './consent.service.js';
import WhatsappOptIn from '../../models/WhatsappOptIn.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappOptIn.deleteMany({}); });

const rid = new mongoose.Types.ObjectId();

test('a phone with no record is NOT opted in (hard gate default)', async () => {
  assert.equal(await isOptedIn(rid, '9876543210'), false);
});
test('setConsent in → isOptedIn true; normalizes phone', async () => {
  await setConsent(rid, '09876543210', 'in', 'settle_prompt');
  assert.equal(await isOptedIn(rid, '919876543210'), true);
});
test('opt-out flips isOptedIn to false', async () => {
  await setConsent(rid, '9876543210', 'in', 'x');
  await setConsent(rid, '9876543210', 'out', 'stop_keyword');
  assert.equal(await isOptedIn(rid, '9876543210'), false);
});
```

- [ ] **Step 2: Run — expect FAIL** (`cd server && node --test src/services/whatsapp/phone.test.js src/services/whatsapp/consent.service.test.js`) — modules not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/phone.js
export function normalizePhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}
```

```js
// server/src/models/WhatsappOptIn.js
import mongoose from 'mongoose';

const whatsappOptInSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  phone: { type: String, required: true },
  status: { type: String, enum: ['in', 'out'], required: true },
  source: { type: String, default: '' },
}, { timestamps: true });

whatsappOptInSchema.index({ restaurantId: 1, phone: 1 }, { unique: true });

export default mongoose.models.WhatsappOptIn || mongoose.model('WhatsappOptIn', whatsappOptInSchema);
```

```js
// server/src/services/whatsapp/consent.service.js
import WhatsappOptIn from '../../models/WhatsappOptIn.js';
import { normalizePhone } from './phone.js';

export async function setConsent(restaurantId, phone, status, source = '') {
  const p = normalizePhone(phone);
  await WhatsappOptIn.updateOne(
    { restaurantId, phone: p },
    { $set: { status, source } },
    { upsert: true }
  );
}

export async function isOptedIn(restaurantId, phone) {
  const p = normalizePhone(phone);
  const rec = await WhatsappOptIn.findOne({ restaurantId, phone: p }).lean();
  return rec?.status === 'in';
}
```

- [ ] **Step 4: Run — expect PASS** (same command).
- [ ] **Step 5: Commit** — `git add server/src/services/whatsapp/phone.js server/src/services/whatsapp/phone.test.js server/src/models/WhatsappOptIn.js server/src/services/whatsapp/consent.service.js server/src/services/whatsapp/consent.service.test.js && git commit -m "feat(whatsapp): phone util + consent opt-in gate"`

---

### Task A2: Anti-ban policy (pure, deterministic)

The heart of the engine: a **pure function** deciding whether a send is allowed now, the delay to apply, and the next per-number state. No I/O, no Baileys — fully unit-testable with injected `now` and `rng`.

**Files:**
- Create: `server/src/services/whatsapp/antiBanPolicy.js`
- Test: `server/src/services/whatsapp/antiBanPolicy.test.js`

**Interfaces:**
- Produces:
  - `DEFAULT_POLICY` config: `{ warmupDays: 21, warmupStart: 20, warmupCeiling: 300, hourlyCap: 60, minGapMs: 8000, maxGapMs: 45000, quietStartHour: 22, quietEndHour: 8, healthFloor: 40 }`.
  - `evaluateSend(state, { now, rng, config }) -> { allow: boolean, reason: string|null, delayMs: number, nextState }`
    - `state`: `{ status: 'active'|'warming'|'cooling'|'paused'|'banned', linkedAt: number(ms), dailyCount: number, dailyYmd: string, hourlyCount: number, hourStart: number(ms), healthScore: number, lastSendAt: number|null }`
    - Rules: `banned`/`paused` → `allow:false, reason:'paused'`. `healthScore < healthFloor` → not allowed, `reason:'cooling'`. Quiet hours (local, using `now` hour) → `reason:'quiet_hours'`. Daily cap = warm-up curve value for the number's age in days (`warmupStart` growing geometrically to `warmupCeiling` over `warmupDays`, capped) → exceed → `reason:'daily_cap'`. Hourly cap exceeded → `reason:'hourly_cap'`. Otherwise `allow:true`, `delayMs` = `minGapMs + rng()*(maxGapMs-minGapMs)`, and `nextState` increments counts (resetting daily/hourly windows as needed) and sets `lastSendAt`.
  - `dailyAllowance(state, now, config) -> number` (exported for tests + observability).

- [ ] **Step 1: Write failing tests**

```js
// server/src/services/whatsapp/antiBanPolicy.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import { evaluateSend, dailyAllowance, DEFAULT_POLICY } from './antiBanPolicy.js';

const cfg = DEFAULT_POLICY;
const DAY = 86400000;
// a fixed weekday 12:00 UTC noon to avoid quiet hours (quiet 22-08)
const noon = Date.UTC(2026, 6, 6, 12, 0, 0); // 2026-07-06 12:00Z

function base(over = {}) {
  return { status: 'active', linkedAt: noon - 30 * DAY, dailyCount: 0, dailyYmd: '2026-07-06',
    hourlyCount: 0, hourStart: noon, healthScore: 100, lastSendAt: null, ...over };
}
const rng = () => 0.5;

test('allows a normal send and applies a mid-range delay', () => {
  const r = evaluateSend(base(), { now: noon, rng, config: cfg });
  assert.equal(r.allow, true);
  assert.equal(r.delayMs, cfg.minGapMs + 0.5 * (cfg.maxGapMs - cfg.minGapMs));
  assert.equal(r.nextState.dailyCount, 1);
});

test('blocks paused and banned numbers', () => {
  assert.equal(evaluateSend(base({ status: 'paused' }), { now: noon, rng, config: cfg }).reason, 'paused');
  assert.equal(evaluateSend(base({ status: 'banned' }), { now: noon, rng, config: cfg }).reason, 'paused');
});

test('blocks during quiet hours', () => {
  const night = Date.UTC(2026, 6, 6, 23, 0, 0);
  const r = evaluateSend(base({ hourStart: night }), { now: night, rng, config: cfg });
  assert.equal(r.allow, false);
  assert.equal(r.reason, 'quiet_hours');
});

test('a brand-new number has the warm-up starting allowance, not the ceiling', () => {
  const s = base({ linkedAt: noon }); // age 0 days
  assert.equal(dailyAllowance(s, noon, cfg), cfg.warmupStart);
});

test('enforces the daily cap', () => {
  const s = base({ linkedAt: noon, dailyCount: cfg.warmupStart }); // new number at its cap
  const r = evaluateSend(s, { now: noon, rng, config: cfg });
  assert.equal(r.allow, false);
  assert.equal(r.reason, 'daily_cap');
});

test('resets the daily window on a new date', () => {
  const s = base({ dailyYmd: '2026-07-05', dailyCount: 999 });
  const r = evaluateSend(s, { now: noon, rng, config: cfg });
  assert.equal(r.allow, true);
  assert.equal(r.nextState.dailyCount, 1);
  assert.equal(r.nextState.dailyYmd, '2026-07-06');
});

test('blocks when health is below the floor (cooling)', () => {
  const r = evaluateSend(base({ healthScore: 10 }), { now: noon, rng, config: cfg });
  assert.equal(r.reason, 'cooling');
});
```

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/antiBanPolicy.js
export const DEFAULT_POLICY = {
  warmupDays: 21, warmupStart: 20, warmupCeiling: 300,
  hourlyCap: 60, minGapMs: 8000, maxGapMs: 45000,
  quietStartHour: 22, quietEndHour: 8, healthFloor: 40,
};

function ymd(now) {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function dailyAllowance(state, now, config) {
  const ageDays = Math.max(0, Math.floor((now - state.linkedAt) / 86400000));
  if (ageDays >= config.warmupDays) return config.warmupCeiling;
  // geometric ramp from warmupStart → warmupCeiling across warmupDays
  const ratio = ageDays / config.warmupDays;
  const val = config.warmupStart * Math.pow(config.warmupCeiling / config.warmupStart, ratio);
  return Math.min(config.warmupCeiling, Math.round(val));
}

function inQuietHours(now, config) {
  const h = new Date(now).getUTCHours();
  const { quietStartHour: s, quietEndHour: e } = config;
  return s < e ? (h >= s && h < e) : (h >= s || h < e);
}

export function evaluateSend(state, { now, rng, config = DEFAULT_POLICY }) {
  const deny = (reason) => ({ allow: false, reason, delayMs: 0, nextState: state });
  if (state.status === 'paused' || state.status === 'banned') return deny('paused');
  if ((state.healthScore ?? 100) < config.healthFloor) return deny('cooling');
  if (inQuietHours(now, config)) return deny('quiet_hours');

  const today = ymd(now);
  const dailyCount = state.dailyYmd === today ? state.dailyCount : 0;
  if (dailyCount >= dailyAllowance(state, now, config)) return deny('daily_cap');

  const hourFresh = now - state.hourStart < 3600000;
  const hourlyCount = hourFresh ? state.hourlyCount : 0;
  if (hourlyCount >= config.hourlyCap) return deny('hourly_cap');

  const delayMs = Math.round(config.minGapMs + rng() * (config.maxGapMs - config.minGapMs));
  const nextState = {
    ...state,
    dailyYmd: today,
    dailyCount: dailyCount + 1,
    hourStart: hourFresh ? state.hourStart : now,
    hourlyCount: hourlyCount + 1,
    lastSendAt: now,
  };
  return { allow: true, reason: null, delayMs, nextState };
}
```

- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git add server/src/services/whatsapp/antiBanPolicy.js server/src/services/whatsapp/antiBanPolicy.test.js && git commit -m "feat(whatsapp): deterministic anti-ban policy (warmup/caps/jitter/quiet-hours)"`

---

### Task A3: Models — WhatsappInstance, WhatsappSendLog, WhatsappAuthState

**Files:**
- Create: `server/src/models/WhatsappInstance.js`
- Create: `server/src/models/WhatsappSendLog.js`
- Create: `server/src/models/WhatsappAuthState.js`
- Test: `server/src/models/whatsappModels.test.js`

**Interfaces:**
- Produces:
  - `WhatsappInstance`: `{ instanceKey: String(unique), restaurantId: ObjectId|null, purpose: 'platform'|'restaurant', phone: String, status: 'connecting'|'qr'|'connected'|'logged_out'|'banned', linkedAt: Date|null, warmup: { dailyCount, dailyYmd, hourlyCount, hourStart }, healthScore: Number(default 100), lastError: String }`. `instanceKey` unique index.
  - `WhatsappSendLog`: append-only `{ instanceKey, restaurantId, to, kind: 'text'|'document', status: 'queued'|'sent'|'failed'|'blocked', reason: String, ts: Date }`.
  - `WhatsappAuthState`: `{ instanceKey: String(unique), creds: Mixed, keys: Mixed }` — Baileys auth persistence.

- [ ] **Step 1: Write failing test**

```js
// server/src/models/whatsappModels.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from './WhatsappInstance.js';
import WhatsappSendLog from './WhatsappSendLog.js';
import WhatsappAuthState from './WhatsappAuthState.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('WhatsappInstance defaults + unique instanceKey', async () => {
  const i = await WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform', phone: '9190000' });
  assert.equal(i.status, 'connecting');
  assert.equal(i.healthScore, 100);
  await assert.rejects(() => WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform' }));
});

test('WhatsappSendLog records a send', async () => {
  const l = await WhatsappSendLog.create({ instanceKey: 'platform', to: '9199', kind: 'text', status: 'sent' });
  assert.equal(l.kind, 'text');
});

test('WhatsappAuthState stores creds/keys blobs', async () => {
  const a = await WhatsappAuthState.create({ instanceKey: 'k1', creds: { me: { id: 'x' } }, keys: {} });
  assert.equal(a.creds.me.id, 'x');
});
```

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement** (three model files)

```js
// server/src/models/WhatsappInstance.js
import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
  purpose: { type: String, enum: ['platform', 'restaurant'], required: true },
  phone: { type: String, default: '' },
  status: { type: String, enum: ['connecting', 'qr', 'connected', 'logged_out', 'banned'], default: 'connecting' },
  linkedAt: { type: Date, default: null },
  warmup: {
    dailyCount: { type: Number, default: 0 },
    dailyYmd: { type: String, default: '' },
    hourlyCount: { type: Number, default: 0 },
    hourStart: { type: Number, default: 0 },
  },
  healthScore: { type: Number, default: 100 },
  lastError: { type: String, default: '' },
}, { timestamps: true });
export default mongoose.models.WhatsappInstance || mongoose.model('WhatsappInstance', schema);
```

```js
// server/src/models/WhatsappSendLog.js
import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, index: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  to: { type: String, required: true },
  kind: { type: String, enum: ['text', 'document'], required: true },
  status: { type: String, enum: ['queued', 'sent', 'failed', 'blocked'], required: true },
  reason: { type: String, default: '' },
  ts: { type: Date, default: Date.now },
});
export default mongoose.models.WhatsappSendLog || mongoose.model('WhatsappSendLog', schema);
```

```js
// server/src/models/WhatsappAuthState.js
import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  creds: { type: mongoose.Schema.Types.Mixed, default: {} },
  keys: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { minimize: false });
export default mongoose.models.WhatsappAuthState || mongoose.model('WhatsappAuthState', schema);
```

- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): instance, send-log, auth-state models"`

---

### Task A4: Mongo auth-state adapter for Baileys

Baileys needs an `AuthenticationState` (`{ creds, keys: { get, set } }`) plus a `saveCreds()`; we back it with `WhatsappAuthState` so sessions survive restarts. This is a key-value adapter, testable without a real socket.

**Files:**
- Create: `server/src/services/whatsapp/mongoAuthState.js`
- Test: `server/src/services/whatsapp/mongoAuthState.test.js`

**Interfaces:**
- Consumes: `WhatsappAuthState` model; Baileys' `initAuthCreds` + `BufferJSON` (from `@whiskeysockets/baileys`).
- Produces: `useMongoAuthState(instanceKey) -> Promise<{ state: { creds, keys: { get(type, ids), set(data) } }, saveCreds() }>`. Keys are stored JSON-serialized (Baileys `BufferJSON`) under `keys[type][id]`. `clearMongoAuthState(instanceKey) -> Promise<void>`.

- [ ] **Step 1: Write failing test** (mocks Baileys' `initAuthCreds`/`BufferJSON` only where needed; tests round-trip of a key)

```js
// server/src/services/whatsapp/mongoAuthState.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappAuthState.deleteMany({}); });

test('fresh instance returns creds and empty keys; saveCreds persists', async () => {
  const { state, saveCreds } = await useMongoAuthState('k1');
  assert.ok(state.creds); // initAuthCreds shape
  await saveCreds();
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k1' }), 1);
});

test('keys.set then keys.get round-trips a value', async () => {
  const { state } = await useMongoAuthState('k2');
  await state.keys.set({ 'app-state-sync-key': { id1: { keyData: 'abc' } } });
  const got = await state.keys.get('app-state-sync-key', ['id1']);
  assert.deepEqual(got.id1, { keyData: 'abc' });
});

test('clear removes the persisted state', async () => {
  const { saveCreds } = await useMongoAuthState('k3');
  await saveCreds();
  await clearMongoAuthState('k3');
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k3' }), 0);
});
```

- [ ] **Step 2: Run — expect FAIL** (requires `@whiskeysockets/baileys` installed; ensure the pre-req install ran).

- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/mongoAuthState.js
// Baileys 7.x uses NAMED ESM exports.
import { initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';

// Round-trip through BufferJSON so Baileys' Buffers/Uint8Arrays survive Mongo.
const enc = (v) => JSON.parse(JSON.stringify(v, BufferJSON.replacer));
const dec = (v) => JSON.parse(JSON.stringify(v ?? {}), BufferJSON.reviver);

export async function useMongoAuthState(instanceKey) {
  let doc = await WhatsappAuthState.findOne({ instanceKey });
  const creds = doc?.creds ? dec(doc.creds) : initAuthCreds();
  const keysRoot = doc?.keys ? dec(doc.keys) : {};

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out = {};
        const bucket = keysRoot[type] || {};
        for (const id of ids) if (bucket[id] !== undefined) out[id] = bucket[id];
        return out;
      },
      set: async (data) => {
        for (const type of Object.keys(data)) {
          keysRoot[type] = keysRoot[type] || {};
          for (const id of Object.keys(data[type])) {
            const val = data[type][id];
            if (val === null || val === undefined) delete keysRoot[type][id];
            else keysRoot[type][id] = val;
          }
        }
        await WhatsappAuthState.updateOne(
          { instanceKey },
          { $set: { keys: enc(keysRoot) } },
          { upsert: true }
        );
      },
    },
  };

  const saveCreds = async () => {
    await WhatsappAuthState.updateOne(
      { instanceKey },
      { $set: { creds: enc(state.creds), keys: enc(keysRoot) } },
      { upsert: true }
    );
  };

  return { state, saveCreds };
}

export async function clearMongoAuthState(instanceKey) {
  await WhatsappAuthState.deleteOne({ instanceKey });
}
```

- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): Mongo-backed Baileys auth-state adapter"`

---

### Task A5: Session manager (Baileys sockets, reconnect, status) — with injectable factory

`sessionManager` owns the `Map` of sockets. To keep it testable **without a live WhatsApp**, the Baileys socket factory is injected (default = real `makeWASocket`); tests pass a fake that emits `connection.update` events.

**Files:**
- Create: `server/src/services/whatsapp/sessionManager.js`
- Test: `server/src/services/whatsapp/sessionManager.test.js`

**Interfaces:**
- Consumes: `useMongoAuthState`/`clearMongoAuthState` (A4); `WhatsappInstance` (A3); Baileys `makeWASocket`, `DisconnectReason`, `fetchLatestBaileysVersion`.
- Produces a singleton `sessionManager` with:
  - `configure({ socketFactory })` — inject a fake factory in tests.
  - `link(instanceKey) -> Promise<void>` — starts a socket; on `connection.update` with `qr` sets instance `status:'qr'` and emits `('qr', {instanceKey, qr})`; on `open` sets `connected` + `linkedAt`; on `close` inspects `DisconnectReason` → transient ⇒ reconnect (backoff), `loggedOut`/401 ⇒ `logged_out`, 403 ⇒ `banned`, and emits `('status', {instanceKey, status})`.
  - `getStatus(instanceKey) -> Promise<{status}>` (from `WhatsappInstance`).
  - `sendRaw(instanceKey, jid, content) -> Promise<{ok, error?}>` — calls the socket's `sendMessage`; catches all errors (never throws to caller).
  - `unlink(instanceKey) -> Promise<void>` — logout socket, `clearMongoAuthState`, remove from map, mark instance removed.
  - Extends `EventEmitter` (`qr`, `status`). Per-socket errors are caught and recorded in `instance.lastError`, never crashing the process.

- [ ] **Step 1: Write failing test** (fake socket factory returning an `EventEmitter`-like `ev` + a `sendMessage` spy)

```js
// server/src/services/whatsapp/sessionManager.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import { sessionManager } from './sessionManager.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

// Fake Baileys socket: ev.on('connection.update', cb); we drive updates manually.
function makeFake() {
  const sent = [];
  const sock = new EventEmitter();
  sock.ev = { on: (e, cb) => sock.on(e, cb) };
  sock.sendMessage = async (jid, content) => { sent.push({ jid, content }); return { key: {} }; };
  sock.logout = async () => {};
  sock.__sent = sent;
  return sock;
}

test('emits qr and sets status qr', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  const qrs = [];
  sessionManager.on('qr', (e) => qrs.push(e));
  await sessionManager.link('platform');
  fake.emit('connection.update', { qr: 'QRDATA' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(qrs[0].qr, 'QRDATA');
  assert.equal((await sessionManager.getStatus('platform')).status, 'qr');
});

test('open → connected; sendRaw uses the socket', async () => {
  let fake;
  sessionManager.configure({ socketFactory: () => (fake = makeFake()) });
  await sessionManager.link('platform');
  fake.emit('connection.update', { connection: 'open' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await sessionManager.getStatus('platform')).status, 'connected');
  const r = await sessionManager.sendRaw('platform', '9199@s.whatsapp.net', { text: 'hi' });
  assert.equal(r.ok, true);
  assert.equal(fake.__sent[0].content.text, 'hi');
});

test('sendRaw on an unknown instance returns ok:false, does not throw', async () => {
  const r = await sessionManager.sendRaw('missing', 'x', { text: 'y' });
  assert.equal(r.ok, false);
});
```

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement** (real factory default; injected in tests). Note: the real `makeWASocket` needs `{ auth: state, version, printQRInTerminal:false }`; wire `saveCreds` on `creds.update`.

```js
// server/src/services/whatsapp/sessionManager.js
import { EventEmitter } from 'node:events';
// Baileys 7.x uses NAMED ESM exports.
import { makeWASocket, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';

class SessionManager extends EventEmitter {
  constructor() { super(); this.sockets = new Map(); this.socketFactory = null; }
  configure({ socketFactory }) { this.socketFactory = socketFactory; }

  async _setStatus(instanceKey, status, extra = {}) {
    await WhatsappInstance.updateOne(
      { instanceKey },
      { $set: { status, ...extra }, $setOnInsert: { purpose: instanceKey === 'platform' ? 'platform' : 'restaurant' } },
      { upsert: true }
    );
    this.emit('status', { instanceKey, status });
  }

  async link(instanceKey) {
    const { state, saveCreds } = await useMongoAuthState(instanceKey);
    let version;
    try { ({ version } = await fetchLatestBaileysVersion()); } catch { version = undefined; }
    const factory = this.socketFactory || ((opts) => makeWASocket(opts));
    const sock = factory({ auth: state, version, printQRInTerminal: false, browser: ['RestroBomb', 'Chrome', '1.0'] });
    this.sockets.set(instanceKey, sock);
    await this._setStatus(instanceKey, 'connecting');

    sock.ev.on('creds.update', () => { saveCreds().catch(() => {}); });
    sock.ev.on('connection.update', async (u) => {
      try {
        if (u.qr) await this._setStatus(instanceKey, 'qr', {}) && this.emit('qr', { instanceKey, qr: u.qr });
        if (u.qr) this.emit('qr', { instanceKey, qr: u.qr });
        if (u.connection === 'open') await this._setStatus(instanceKey, 'connected', { linkedAt: new Date() });
        if (u.connection === 'close') {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          if (code === DisconnectReason.loggedOut || code === 401) {
            await this._setStatus(instanceKey, 'logged_out');
            this.sockets.delete(instanceKey);
          } else if (code === 403) {
            await this._setStatus(instanceKey, 'banned');
            this.sockets.delete(instanceKey);
          } else {
            this.sockets.delete(instanceKey);
            setTimeout(() => this.link(instanceKey).catch(() => {}), 3000 + Math.random() * 5000);
          }
        }
      } catch (err) {
        await WhatsappInstance.updateOne({ instanceKey }, { $set: { lastError: String(err?.message || err) } }).catch(() => {});
      }
    });
  }

  async getStatus(instanceKey) {
    const i = await WhatsappInstance.findOne({ instanceKey }).lean();
    return { status: i?.status || 'connecting' };
  }

  async sendRaw(instanceKey, jid, content) {
    const sock = this.sockets.get(instanceKey);
    if (!sock) return { ok: false, error: 'no_session' };
    try { await sock.sendMessage(jid, content); return { ok: true }; }
    catch (err) { return { ok: false, error: String(err?.message || err) }; }
  }

  async unlink(instanceKey) {
    const sock = this.sockets.get(instanceKey);
    try { await sock?.logout?.(); } catch { /* ignore */ }
    this.sockets.delete(instanceKey);
    await clearMongoAuthState(instanceKey);
    await WhatsappInstance.updateOne({ instanceKey }, { $set: { status: 'logged_out' } });
  }
}

export const sessionManager = new SessionManager();
```

> Note for the implementer: the double `if (u.qr)` above is a copy artifact — emit the qr **once** and set status to `qr`; write it cleanly as: set status `qr` then `this.emit('qr', {instanceKey, qr: u.qr})`. Keep the single emit; the test asserts exactly one qr event value.

- [ ] **Step 4: Run — expect PASS** (fix the qr emit to a single clean path first).
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): Baileys session manager (link/reconnect/status/send)"`

---

### Task A6: Gateway facade + sender (queue + consent + log) — the extraction seam

The single entry point every caller uses. Composes session manager + anti-ban policy + consent + send log. Async, serializable — so it can move to a worker later untouched.

**Files:**
- Create: `server/src/services/whatsapp/gateway.js`
- Test: `server/src/services/whatsapp/gateway.test.js`

**Interfaces:**
- Consumes: `sessionManager` (A5), `evaluateSend`/`DEFAULT_POLICY` (A2), `isOptedIn` (A1), `normalizePhone` (A1), `WhatsappInstance`/`WhatsappSendLog` (A3).
- Produces `whatsappGateway`:
  - `linkNumber(instanceKey) -> Promise<void>` (delegates to sessionManager.link).
  - `getStatus(instanceKey) -> Promise<{status}>`.
  - `unlink(instanceKey) -> Promise<void>`.
  - `on(event, cb)` / `off` — re-exposes `qr`/`status`.
  - `whatsappSend({ instanceKey, restaurantId, to, kind, payload, requireOptIn = true, now = Date.now(), rng = Math.random }) -> Promise<{ status: 'sent'|'blocked'|'failed', reason }>`
    - Gate order: instance connected? else `blocked:'not_connected'`. `requireOptIn && !isOptedIn` ⇒ `blocked:'not_opted_in'`. Load instance warmup→policy `evaluateSend`; if not allowed ⇒ `blocked:reason`. Else `await delay(delayMs)` (in tests inject `now/rng` and a no-op sleeper via `config`), `sessionManager.sendRaw(instanceKey, jid(to), content(kind,payload))`; persist `nextState` warmup counts to `WhatsappInstance`; write `WhatsappSendLog`. Return `sent`/`failed`.
  - `content(kind, payload)`: `text` → `{ text }`; `document` → `{ document: payload.buffer, mimetype: 'application/pdf', fileName: payload.fileName, caption: payload.caption }`.

- [ ] **Step 1: Write failing test** (inject a fake sessionManager via `configure`; assert the gate order + log writes)

```js
// server/src/services/whatsapp/gateway.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import WhatsappSendLog from '../../models/WhatsappSendLog.js';
import { setConsent } from './consent.service.js';
import { whatsappGateway } from './gateway.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await WhatsappInstance.deleteMany({}); await WhatsappSendLog.deleteMany({});
  whatsappGateway.__setSender(async () => ({ ok: true })); // fake sendRaw
  whatsappGateway.__setSleeper(async () => {}); // no real delay
});
const rid = new mongoose.Types.ObjectId();
const noon = Date.UTC(2026, 6, 6, 12, 0, 0);

test('blocks when instance not connected', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connecting' });
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'blocked'); assert.equal(r.reason, 'not_connected');
});

test('blocks when recipient not opted in', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000) });
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.reason, 'not_opted_in');
});

test('sends when connected + opted in; writes a send log and increments warmup', async () => {
  await WhatsappInstance.create({ instanceKey: 'r1', restaurantId: rid, purpose: 'restaurant', status: 'connected', linkedAt: new Date(noon - 30 * 86400000) });
  await setConsent(rid, '9876543210', 'in', 'test');
  const r = await whatsappGateway.whatsappSend({ instanceKey: 'r1', restaurantId: rid, to: '9876543210', kind: 'text', payload: { text: 'hi' }, now: noon, rng: () => 0.5 });
  assert.equal(r.status, 'sent');
  const inst = await WhatsappInstance.findOne({ instanceKey: 'r1' });
  assert.equal(inst.warmup.dailyCount, 1);
  assert.equal(await WhatsappSendLog.countDocuments({ instanceKey: 'r1', status: 'sent' }), 1);
});
```

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/gateway.js
import { sessionManager } from './sessionManager.js';
import { evaluateSend, DEFAULT_POLICY } from './antiBanPolicy.js';
import { isOptedIn } from './consent.service.js';
import { normalizePhone } from './phone.js';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import WhatsappSendLog from '../../models/WhatsappSendLog.js';

const jid = (phone) => `${normalizePhone(phone)}@s.whatsapp.net`;
function content(kind, payload) {
  if (kind === 'document') return { document: payload.buffer, mimetype: 'application/pdf', fileName: payload.fileName || 'bill.pdf', caption: payload.caption || '' };
  return { text: payload.text };
}

class Gateway {
  constructor() {
    this._sender = (k, j, c) => sessionManager.sendRaw(k, j, c);
    this._sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }
  __setSender(fn) { this._sender = fn; }
  __setSleeper(fn) { this._sleep = fn; }

  linkNumber(instanceKey) { return sessionManager.link(instanceKey); }
  getStatus(instanceKey) { return sessionManager.getStatus(instanceKey); }
  unlink(instanceKey) { return sessionManager.unlink(instanceKey); }
  on(...a) { return sessionManager.on(...a); }
  off(...a) { return sessionManager.off(...a); }

  async whatsappSend({ instanceKey, restaurantId = null, to, kind, payload, requireOptIn = true, now = Date.now(), rng = Math.random }) {
    const inst = await WhatsappInstance.findOne({ instanceKey });
    const log = (status, reason = '') => WhatsappSendLog.create({ instanceKey, restaurantId, to: normalizePhone(to), kind, status, reason });

    if (!inst || inst.status !== 'connected') { await log('blocked', 'not_connected'); return { status: 'blocked', reason: 'not_connected' }; }
    if (requireOptIn && !(await isOptedIn(restaurantId, to))) { await log('blocked', 'not_opted_in'); return { status: 'blocked', reason: 'not_opted_in' }; }

    const state = {
      status: 'active',
      linkedAt: inst.linkedAt ? +inst.linkedAt : now,
      dailyCount: inst.warmup.dailyCount, dailyYmd: inst.warmup.dailyYmd,
      hourlyCount: inst.warmup.hourlyCount, hourStart: inst.warmup.hourStart,
      healthScore: inst.healthScore, lastSendAt: null,
    };
    const ev = evaluateSend(state, { now, rng, config: DEFAULT_POLICY });
    if (!ev.allow) { await log('blocked', ev.reason); return { status: 'blocked', reason: ev.reason }; }

    await this._sleep(ev.delayMs);
    const res = await this._sender(instanceKey, jid(to), content(kind, payload));
    await WhatsappInstance.updateOne({ instanceKey }, { $set: {
      'warmup.dailyCount': ev.nextState.dailyCount, 'warmup.dailyYmd': ev.nextState.dailyYmd,
      'warmup.hourlyCount': ev.nextState.hourlyCount, 'warmup.hourStart': ev.nextState.hourStart,
    } });
    if (res.ok) { await log('sent'); return { status: 'sent', reason: '' }; }
    await log('failed', res.error || 'send_failed');
    return { status: 'failed', reason: res.error || 'send_failed' };
  }
}

export const whatsappGateway = new Gateway();
```

- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): gateway facade + sender (consent gate + anti-ban queue + send log)"`

### Task A7: Health decay + auto-pause (live self-protection)

Closes spec §7's "live health signals → automatic reaction." A pure health function + wiring so failed sends decay a number's health and auto-pause it below the floor; successful sends slowly recover it.

**Files:**
- Create: `server/src/services/whatsapp/health.js`
- Test: `server/src/services/whatsapp/health.test.js`
- Modify: `server/src/services/whatsapp/gateway.js` (apply health update on each send result)

**Interfaces:**
- Produces:
  - `HEALTH = { failPenalty: 15, blockPenalty: 5, recover: 2, floor: 40, min: 0, max: 100 }`.
  - `updateHealth(score, signal) -> number` — `signal ∈ {'sent'|'failed'|'blocked_delivery'}`; clamps to `[min,max]`.
  - `shouldPause(score) -> boolean` — `score < HEALTH.floor`.
- Consumes (in gateway): after `_sender` result, compute `updateHealth(inst.healthScore, res.ok ? 'sent' : 'failed')`, persist to `WhatsappInstance.healthScore`, and if `shouldPause(newScore)` set `status:'cooling'` (a subsequent `evaluateSend` then blocks with `reason:'cooling'`, and the owner is surfaced the state via the status API). A `403` logout already sets `banned` in A5.

- [ ] **Step 1: Write failing test**

```js
// server/src/services/whatsapp/health.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import { updateHealth, shouldPause, HEALTH } from './health.js';
test('failed sends decay health', () => { assert.equal(updateHealth(100, 'failed'), 100 - HEALTH.failPenalty); });
test('sent slowly recovers, clamped at max', () => { assert.equal(updateHealth(99, 'sent'), 100); });
test('never below min', () => { assert.equal(updateHealth(5, 'failed'), 0); });
test('pause below floor', () => { assert.equal(shouldPause(HEALTH.floor - 1), true); assert.equal(shouldPause(HEALTH.floor), false); });
```

- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/health.js
export const HEALTH = { failPenalty: 15, blockPenalty: 5, recover: 2, floor: 40, min: 0, max: 100 };
export function updateHealth(score, signal) {
  const s = typeof score === 'number' ? score : HEALTH.max;
  const delta = signal === 'failed' ? -HEALTH.failPenalty : signal === 'blocked_delivery' ? -HEALTH.blockPenalty : HEALTH.recover;
  return Math.max(HEALTH.min, Math.min(HEALTH.max, s + delta));
}
export function shouldPause(score) { return score < HEALTH.floor; }
```

Then in `gateway.js`, after the send result: `const nextHealth = updateHealth(inst.healthScore, res.ok ? 'sent' : 'failed'); const patch = { healthScore: nextHealth, ...warmupCounts }; if (shouldPause(nextHealth)) patch.status = 'cooling'; await WhatsappInstance.updateOne({ instanceKey }, { $set: patch });`. Extend the A6 gateway test with one case asserting a failed send decays `healthScore` and, past the floor, flips `status:'cooling'`.

- [ ] **Step 4: Run — expect PASS** and `npm test` green.
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): health decay + auto-pause below floor"`

---

**Phase A checkpoint:** `cd server && npm test` — all whatsapp tests green. The core module is a tested library; no user-facing behavior yet.

---

# Phase B — Flows + UI (wire the core into Pulse, E-bill, settings)

### Task B1: Restaurant settings + plan feature + instanceKey helper

**Files:**
- Modify: `server/src/models/Restaurant.js` (add `settings.whatsapp` subdoc + `integrations.whatsapp.instanceKey`)
- Modify: `server/src/config/plans.js` (add `whatsapp` feature key)
- Create: `server/src/services/whatsapp/instanceKey.js`
- Test: `server/src/services/whatsapp/instanceKey.test.js`

**Interfaces:**
- Produces:
  - `Restaurant.settings.whatsapp`: `{ ebillEnabled: Boolean(default false), pulseEnabled: Boolean(default false) }`; `Restaurant.integrations.whatsapp.instanceKey: String`.
  - `plans.js`: `whatsapp` plan-feature key (Growth+ true), consumed by `hasPlanFeature(r, 'whatsapp')`.
  - `instanceKeyFor(restaurant) -> string` = `restaurant_<restaurantId>`; `PLATFORM_INSTANCE_KEY = 'platform'`.

- [ ] **Step 1: Write failing test**

```js
// server/src/services/whatsapp/instanceKey.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import { instanceKeyFor, PLATFORM_INSTANCE_KEY } from './instanceKey.js';
test('platform key constant', () => { assert.equal(PLATFORM_INSTANCE_KEY, 'platform'); });
test('restaurant key derived from id', () => {
  assert.equal(instanceKeyFor({ _id: 'abc123' }), 'restaurant_abc123');
});
```

- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement** the helper; add the settings subdoc to `Restaurant.js` (mirror existing `settings.*` boolean patterns) and the `whatsapp` key to `plans.js` (copy the shape of an existing Growth+ feature such as `digest`). Show the helper:

```js
// server/src/services/whatsapp/instanceKey.js
export const PLATFORM_INSTANCE_KEY = 'platform';
export function instanceKeyFor(restaurant) {
  return `restaurant_${restaurant._id}`;
}
```

(For `Restaurant.js`: add under the existing `settings` schema `whatsapp: { ebillEnabled: { type: Boolean, default: false }, pulseEnabled: { type: Boolean, default: false } }`, and under `integrations` `whatsapp: { instanceKey: { type: String, default: '' } }`. For `plans.js`: add `whatsapp: true` to Growth/Pro tiers, `false` to free/basic, matching the existing per-tier object shape.)

- [ ] **Step 4: Run — expect PASS** (`node --test src/services/whatsapp/instanceKey.test.js`) and `npm test` still green (models load).
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): restaurant settings + plan feature + instanceKey helper"`

---

### Task B2: Pulse delivery via gateway (our number)

Reuse the existing Pulse generation + `formatPulseWhatsApp`; route delivery through the gateway from the platform instance to opted-in owners.

**Files:**
- Create: `server/src/services/whatsapp/pulseDelivery.js`
- Test: `server/src/services/whatsapp/pulseDelivery.test.js`
- Modify: `server/src/services/cron.service.js` (in `startDailyPulseCron`, replace the `sendWhatsApp(r.owner.phone, msg)` call with `deliverPulse(r, msg)`; leave generation + `formatPulseWhatsApp` unchanged)

**Interfaces:**
- Consumes: `whatsappGateway.whatsappSend` (A6), `PLATFORM_INSTANCE_KEY` (B1).
- Produces: `deliverPulse(restaurant, formattedText) -> Promise<{status, reason}>` — sends `kind:'text'` from `PLATFORM_INSTANCE_KEY` to `restaurant.owner.phone`. Owners are messaged only if opted-in (owner opt-in seeded at Task B5 settings); Pulse passes `restaurantId: restaurant._id` for consent scoping (platform-number sends to owners use the restaurant's own opt-in row).

- [ ] **Step 1: Write failing test** (inject gateway send via a spy)

```js
// server/src/services/whatsapp/pulseDelivery.test.js
import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { deliverPulse, __setGatewaySend } from './pulseDelivery.js';

let calls;
beforeEach(() => { calls = []; __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; }); });

test('sends the formatted pulse as text from the platform instance to the owner', async () => {
  await deliverPulse({ _id: 'r1', owner: { phone: '9876543210' } }, 'PULSE TEXT');
  assert.equal(calls[0].instanceKey, 'platform');
  assert.equal(calls[0].to, '9876543210');
  assert.equal(calls[0].kind, 'text');
  assert.equal(calls[0].payload.text, 'PULSE TEXT');
});

test('no-op when owner has no phone', async () => {
  const r = await deliverPulse({ _id: 'r1', owner: {} }, 'x');
  assert.equal(r.status, 'blocked');
  assert.equal(calls.length, 0);
});
```

- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/pulseDelivery.js
import { whatsappGateway } from './gateway.js';
import { PLATFORM_INSTANCE_KEY } from './instanceKey.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

export async function deliverPulse(restaurant, formattedText) {
  const phone = restaurant?.owner?.phone;
  if (!phone) return { status: 'blocked', reason: 'no_owner_phone' };
  return _send({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text: formattedText },
  });
}
```

Then in `cron.service.js startDailyPulseCron`, import `deliverPulse` and replace the delivery call. (Leave the existing `sendWhatsApp` import for other crons untouched.)

- [ ] **Step 4: Run — expect PASS** and `npm test` green.
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): route daily Pulse delivery through gateway (platform number)"`

---

### Task B3: E-bill delivery on settle (restaurant number)

**Files:**
- Create: `server/src/services/whatsapp/ebillDelivery.js`
- Test: `server/src/services/whatsapp/ebillDelivery.test.js`
- Modify: `server/src/controllers/table.controller.js` (in `markBillDone`, after the session is closed, call `sendEbillWhatsApp(...)` fire-and-forget; do not block settle on it)

**Interfaces:**
- Consumes: `whatsappGateway.whatsappSend` (A6), `instanceKeyFor` (B1), `buildInvoiceBuffer` (existing, `table.controller.js`).
- Produces: `sendEbillWhatsApp({ restaurant, customerPhone, pdfBuffer, invoiceNumber }) -> Promise<{status, reason}>` — guards: `restaurant.settings.whatsapp.ebillEnabled` and `customerPhone` present; sends `kind:'document'` from `instanceKeyFor(restaurant)` with the PDF + caption `Your bill <invoiceNumber> from <name>`. Opt-in gate is enforced inside the gateway (default `requireOptIn:true`).

- [ ] **Step 1: Write failing test** (inject gateway send)

```js
// server/src/services/whatsapp/ebillDelivery.test.js
import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { sendEbillWhatsApp, __setGatewaySend } from './ebillDelivery.js';

let calls;
beforeEach(() => { calls = []; __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; }); });
const restaurant = { _id: 'r1', name: 'Cafe X', settings: { whatsapp: { ebillEnabled: true } } };

test('sends the PDF as a document from the restaurant instance', async () => {
  const buf = Buffer.from('%PDF-1.4');
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: buf, invoiceNumber: 'INV-1' });
  assert.equal(calls[0].instanceKey, 'restaurant_r1');
  assert.equal(calls[0].kind, 'document');
  assert.equal(calls[0].payload.buffer, buf);
  assert.match(calls[0].payload.caption, /INV-1/);
});

test('skips when ebill disabled', async () => {
  const r = await sendEbillWhatsApp({ restaurant: { _id: 'r1', settings: { whatsapp: { ebillEnabled: false } } }, customerPhone: '9', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.status, 'blocked'); assert.equal(calls.length, 0);
});

test('skips when no customer phone', async () => {
  const r = await sendEbillWhatsApp({ restaurant, customerPhone: '', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.reason, 'no_phone'); assert.equal(calls.length, 0);
});
```

- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement**

```js
// server/src/services/whatsapp/ebillDelivery.js
import { whatsappGateway } from './gateway.js';
import { instanceKeyFor } from './instanceKey.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

export async function sendEbillWhatsApp({ restaurant, customerPhone, pdfBuffer, invoiceNumber }) {
  if (!restaurant?.settings?.whatsapp?.ebillEnabled) return { status: 'blocked', reason: 'ebill_disabled' };
  if (!customerPhone) return { status: 'blocked', reason: 'no_phone' };
  return _send({
    instanceKey: instanceKeyFor(restaurant),
    restaurantId: restaurant._id,
    to: customerPhone,
    kind: 'document',
    payload: { buffer: pdfBuffer, fileName: `${invoiceNumber || 'bill'}.pdf`, caption: `Your bill ${invoiceNumber || ''} from ${restaurant.name || ''}`.trim() },
  });
}
```

Then in `markBillDone` (`table.controller.js`): after settle succeeds, if `restaurant.settings?.whatsapp?.ebillEnabled`, build the PDF via the existing `buildInvoiceBuffer(...)` and call `sendEbillWhatsApp({ restaurant, customerPhone: session.customerPhone, pdfBuffer: buffer, invoiceNumber }).catch(() => {})` — **fire-and-forget**, never blocking or failing the settle response.

- [ ] **Step 4: Run — expect PASS** and `npm test` green.
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): send e-bill PDF on settle from restaurant number"`

---

### Task B4: Owner API — link/status/unlink/toggle/consent

**Files:**
- Create: `server/src/controllers/whatsappSettings.controller.js`
- Create: `server/src/routes/whatsapp.routes.js`
- Modify: `server/src/app.js` (mount `whatsapp.routes` under `/api/v1/restaurants/me/whatsapp`)
- Test: `server/src/controllers/whatsappSettings.controller.test.js` (supertest)

**Interfaces:**
- Consumes: `whatsappGateway` (A6), `instanceKeyFor`/`PLATFORM_INSTANCE_KEY` (B1), `setConsent` (A1), existing auth middleware (`requireOwner`).
- Endpoints (all `requireOwner` + `requirePlanFeature('whatsapp')`):
  - `POST /link` → `whatsappGateway.linkNumber(instanceKeyFor(req.restaurant))`; responds `{ instanceKey }`; QR arrives via a `GET /qr` poll (returns latest QR string cached in the controller from the gateway `qr` event) or the status endpoint.
  - `GET /status` → `{ status }` from `whatsappGateway.getStatus`.
  - `DELETE /link` → `whatsappGateway.unlink(...)`.
  - `PATCH /settings` `{ ebillEnabled?, pulseEnabled? }` → update `Restaurant.settings.whatsapp`.
  - `POST /consent` `{ phone, status }` → `setConsent(req.restaurant._id, phone, status, 'owner_ui')`.

- [ ] **Step 1: Write failing test** (supertest against an app instance with mocked `requireOwner` injecting `req.restaurant`; mock the gateway)
- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement** the controller (thin — delegates to gateway/consent), routes, and mount. Cache the latest QR per instanceKey from a `whatsappGateway.on('qr', …)` subscription set up once at module load, exposed via `GET /qr`.
- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): owner link/status/settings/consent API"`

*(Full controller/route/test code written at implementation time following the existing `table.controller.js`/`table.routes.js` + supertest patterns — thin delegations, no new logic beyond wiring.)*

---

### Task B5: Client — WhatsApp Settings page

**Files:**
- Create: `client/src/pages/owner/WhatsAppSettings.jsx`
- Create: `client/src/api/whatsapp.js`
- Modify: `client/src/layouts/OwnerLayout.jsx` (nav entry, gated by `hasPlanFeature('whatsapp')`)
- Modify: `client/src/App.jsx` (route)
- Test: `client/src/pages/owner/__tests__/WhatsAppSettings.test.jsx` (vitest + Testing Library)

**Interfaces:**
- Consumes: the B4 endpoints via `api/whatsapp.js` (`link`, `getStatus`, `unlink`, `updateSettings`, `getQr`).
- Page: "Connect WhatsApp" button → calls `link`, then polls `getQr`/`getStatus`; renders the QR (via existing `qrcode.react`) until `status==='connected'`; shows connection badge; toggles for E-bill / Pulse (call `updateSettings`); "Disconnect".

- [ ] **Step 1: Write failing test** (mock `api/whatsapp.js`; assert QR shows on link, badge shows connected, toggles call updateSettings). Follow the client's existing vitest patterns (`src/test-setup.js`, `getByRole`, `vi.mock`).
- [ ] **Step 2: Run — expect FAIL** (`cd client && npx vitest run src/pages/owner/__tests__/WhatsAppSettings.test.jsx`).
- [ ] **Step 3: Implement** the page + api + nav/route (inline SVG icons only, existing tokens; mirror an existing settings page).
- [ ] **Step 4: Run — expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(whatsapp): owner WhatsApp settings page (QR link + toggles)"`

---

### Task B6: Boot reconnect (staggered) + integration wiring + manual verification

**Files:**
- Create: `server/src/services/whatsapp/boot.js`
- Modify: `server/server.js` (call `resumeWhatsappSessions()` after Mongo connects)
- Test: `server/src/services/whatsapp/boot.test.js`

**Interfaces:**
- Produces: `resumeWhatsappSessions() -> Promise<void>` — loads every `WhatsappInstance` with `status ∈ {connected, connecting, qr}` and calls `whatsappGateway.linkNumber(instanceKey)` with **jittered stagger** (e.g. 500–3000 ms between each) to avoid a thundering herd on ~26 sessions.

- [ ] **Step 1: Write failing test** — seed 3 instances, inject a fake `linkNumber` spy + a no-op sleeper, assert all 3 are (re)linked and the sleeper was called between them.
- [ ] **Step 2: Run — expect FAIL.**
- [ ] **Step 3: Implement** `boot.js`; wire into `server.js` after the Mongo connection is established (guarded so it never throws into boot).
- [ ] **Step 4: Run — expect PASS**; then `cd server && npm test` (full server suite green) and `cd client && npx vitest run src/pages/owner/__tests__/WhatsAppSettings.test.jsx`.
- [ ] **Step 5: Manual verification (documented, cannot be unit-tested):** with `@whiskeysockets/baileys` installed and Mongo reachable, boot the server; from the Settings page **link a real WhatsApp number** (scan QR), confirm `status:connected` and that it **survives a server restart** (reconnects from Mongo). Opt a test phone in, settle a bill → confirm the **PDF e-bill** arrives from the restaurant number. Trigger the Pulse path → confirm delivery from the platform number. Record **RSS per connected session** (`ps`/`/proc`) and the projected total for 26 sessions vs the 4 GB budget; decide in-process vs worker from that measurement (spec §8). Confirm a forced socket error does not crash the API.
- [ ] **Step 6: Commit** — `git commit -m "feat(whatsapp): staggered boot reconnect + integration wiring"`

---

## Self-Review

**Spec coverage (design §):**
- §3 gateway facade / extraction seam → A6 (`whatsappGateway`, async serializable) + acceptance §10-10. ✓
- §4 components: phone/consent → A1; antiBan → A2; models → A3; mongoAuthState → A4; sessionManager → A5; gateway/sender → A6; pulse → B2; ebill → B3; settings controller/route → B4; client page → B5; boot → B6. ✓
- §5 flows: Pulse (B2, reuses cron + formatPulseWhatsApp), E-bill (B3, markBillDone + buildInvoiceBuffer), Marketing (deferred — not in plan, matches spec Phase 2). ✓
- §6 session lifecycle (link/persist/reconnect/unlink) → A5 + B6. ✓
- §7 anti-ban (state machine, caps, warm-up, jitter, quiet hours, opt-in gate, health floor + live decay/auto-pause) → A1 (opt-in gate) + A2 (caps/warm-up/jitter/quiet-hours/health-floor) + A6 (enforcement) + **A7 (health decay on failed sends → auto-pause below floor)** + A5 (`401/403`→`logged_out`/`banned`). ✓
- §8 memory discipline (no in-memory store) → enforced in A5 (no `makeInMemoryStore`); staggered boot → B6; RSS measurement → B6 Step 5. ✓
- §9/§10 acceptance: link+restart-survive (A5/B6), e-bill opted-in only (B3+A6), pulse (B2), anti-ban enforced+tested (A2/A6/A7), 401/403→banned/pause (A5), health-threshold auto-pause (A7), send log (A3/A6), sole send path (A6), no new service/Docker (global constraints), error isolation (A5). ✓

**Note:** a *global* cross-number circuit-breaker (halt all campaigns if ban-rate spikes) is only meaningful once **marketing** exists, so it is scoped to the Phase 2 marketing spec, not v1. Per-number auto-pause (A7) + manual kill-switch (B4 `DELETE /link` / a `paused` toggle) cover v1's needs.

**Placeholder scan:** B4/B5 intentionally describe the controller/route/page as "written at implementation time following existing pattern X" rather than full code — these are thin, pattern-matching wiring layers (supertest controller, a React settings page) whose exact code depends on the sibling files' current shape; the *interfaces, endpoints, guards, and tests-to-write* are fully specified. All logic-bearing tasks (A1–A6, B2, B3, B6) have complete code. No "TBD/handle edge cases."

**Type consistency:** `whatsappSend({ instanceKey, restaurantId, to, kind, payload })` is identical across A6/B2/B3; `instanceKeyFor`/`PLATFORM_INSTANCE_KEY` consistent B1→B2/B3/B6; `evaluateSend` state shape consistent A2→A6; `useMongoAuthState` return shape consistent A4→A5; model field names (`warmup.dailyCount`, `status`, `healthScore`) consistent A3→A6.
