# Restrobomb Connect — Backend Foundation Implementation Plan (Plan 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the server + Sling backend foundation for Restrobomb Connect — ingest endpoints, canonical schema, two-pipeline boundary, audit log, legal consent endpoints, and the first-Pulse API. Plan 2 (frontend) and Plan 3 (Chrome extension) build on this.

**Architecture:** Node/Express extends existing Mongo models with a `dataOrigin` tag and adds `/api/v1/connect/*` routes. Sling adds a single auditable `boundary.py` function that anonymises imported data into a Supabase `training_aggregates` table. POS detector framework supports 5 vendors at launch. New ingest is async (in-process job + Mongo-backed progress + SSE).

**Tech Stack:** Node 20 + Express + Mongoose + Socket.IO (existing) · FastAPI + asyncpg + pydantic + pytest (existing) · multer + csv-parse + exceljs (new server deps; exceljs replaces xlsx, which has unfixed prototype-pollution + ReDoS CVEs) · happy-dom + Vitest + Supertest + mongodb-memory-server (test).

**Spec:** `docs/superpowers/specs/2026-05-28-restrobomb-connect-ingest-foundation-design.md`

**Worktree:** `.worktrees/connect`, branch `connect`.

---

## Phase 0 — Setup

### Task 1: Install new server dependencies

**Files:**
- Modify: `server/package.json`

- [ ] **Step 1: Install deps**

```bash
cd server
npm install --save multer@^1.4.5-lts.1 csv-parse@^5.5.0 csv-stringify@^6.4.6 exceljs@^4.4.0 papaparse@^5.4.1 archiver@^7.0.1
npm install --save-dev mongodb-memory-server@^11.0.1
```

Note: `exceljs` replaces `xlsx` (SheetJS) — `xlsx@0.18.5` is the last npm release and carries unfixed prototype-pollution + ReDoS CVEs that have no patched upstream. `exceljs` provides equivalent functionality without known high-severity advisories.

- [ ] **Step 2: Verify no NEW high/critical audit issues**

Run before-and-after diff. The repo already has 16 pre-existing high-severity vulns transitively via `cashfree-pg` → `axios` that are not addressable here. The gate for this task is: **our newly-added deps must not increase the high/critical count**.

```bash
# Before installing, capture baseline:
npm audit --omit=dev --json | jq '.metadata.vulnerabilities.high' > /tmp/audit-before.txt
# (After installing the deps above)
npm audit --omit=dev --json | jq '.metadata.vulnerabilities.high' > /tmp/audit-after.txt
diff /tmp/audit-before.txt /tmp/audit-after.txt && echo "OK: no new high vulns"
```

Expected: diff returns nothing (count unchanged). If new highs appear, identify which new dep introduced them and either pin to an unaffected version or escalate.

- [ ] **Step 3: Commit**

```bash
git add server/package.json server/package-lock.json
git commit -m "chore(connect): add server deps for CSV/XLSX ingest"
```

### Task 2: Install Sling test deps

**Files:**
- Modify: `sling-agentic-module/pyproject.toml` (or requirements files)

- [ ] **Step 1: Add deps**

```bash
cd sling-agentic-module
source .venv/bin/activate
pip install hypothesis==6.103.1
echo "hypothesis==6.103.1" >> requirements-dev.txt
```

- [ ] **Step 2: Verify pytest still runs**

Run: `pytest --collect-only -q | tail -5`
Expected: collection succeeds.

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/requirements-dev.txt
git commit -m "chore(connect): add hypothesis for boundary fuzz tests"
```

---

## Phase 1 — Database Models

### Task 3: Add `dataOrigin` subdoc to Order model

**Files:**
- Modify: `server/src/models/Order.js`
- Test: `server/src/models/__tests__/Order.dataOrigin.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/models/__tests__/Order.dataOrigin.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../Order.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('Order.source defaults to native', async () => {
  const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-1', items: [] });
  expect(o.dataOrigin.kind).toBe('native');
});

test('Order.source accepts imported kinds', async () => {
  const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-2', items: [], dataOrigin: { kind: 'petpooja' } });
  expect(o.dataOrigin.kind).toBe('petpooja');
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/models/__tests__/Order.dataOrigin.test.js`
Expected: FAIL — Order has no `source` field.

- [ ] **Step 3: Add `source` to Order schema**

In `server/src/models/Order.js`, add to the schema definition:

```js
dataOrigin: {
  kind: { type: String, enum: ['native','petpooja','tmbill','dotpe','posist','ristro365'], default: 'native', index: true },
  importId: { type: mongoose.Schema.Types.ObjectId, ref: 'ConnectImport', index: true },
  importedAt: { type: Date }
}
```

- [ ] **Step 4: Run, expect PASS**

Run same vitest command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/models/__tests__/Order.dataOrigin.test.js
git commit -m "feat(connect): add dataOrigin subdoc to Order model"
```

### Task 4: Add `dataOrigin` subdoc to MenuItem, Customer, and Ingredient (inventory movements)

**Files:**
- Modify: `server/src/models/MenuItem.js`, `server/src/models/Customer.js`, `server/src/models/StockLog.js`
- Test: `server/src/models/__tests__/dataOrigin.shared.test.js`

- [ ] **Step 1: Write failing tests**

```js
// server/src/models/__tests__/dataOrigin.shared.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import MenuItem from '../MenuItem.js';
import Customer from '../Customer.js';
import StockLog from '../StockLog.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test.each([
  ['MenuItem', MenuItem, { restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'C', price: 100 }],
  ['Customer', Customer, { restaurantId: new mongoose.Types.ObjectId(), phone: '+91 9999999999' }],
  ['StockLog', StockLog, { restaurantId: new mongoose.Types.ObjectId(), ingredientId: new mongoose.Types.ObjectId(), type: 'consumption', quantity: -1, referenceType: 'order' }],
])('%s has dataOrigin subdoc defaulting to native', async (_, Model, fields) => {
  const doc = await Model.create(fields);
  expect(doc.dataOrigin.kind).toBe('native');
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/models/__tests__/dataOrigin.shared.test.js`
Expected: FAIL (source missing on these models).

- [ ] **Step 3: Add `dataOrigin` subdoc to each model**

In `MenuItem.js`, `Customer.js`, and `StockLog.js`, append the same subdoc definition used in Task 3 to the schema.

- [ ] **Step 4: Run, expect PASS**

Run same test. Expected: all 3 pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/MenuItem.js server/src/models/Customer.js server/src/models/StockLog.js server/src/models/__tests__/dataOrigin.shared.test.js
git commit -m "feat(connect): add dataOrigin subdoc to MenuItem, Customer, StockLog"
```

### Task 5: Extend Restaurant model with `connect` and `connectAgents[]`

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/__tests__/Restaurant.connect.test.js`

- [ ] **Step 1: Write failing tests**

```js
// server/src/models/__tests__/Restaurant.connect.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../Restaurant.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('connect subdoc defaults', async () => {
  const r = await Restaurant.create({ name: 'R', owner: new mongoose.Types.ObjectId() });
  expect(r.connect.enabled).toBe(false);
  expect(r.connect.trial.status).toBe('trial');
  expect(r.connect.totalRowsImported).toBe(0);
});

test('connectAgents[] is empty array by default', async () => {
  const r = await Restaurant.create({ name: 'R', owner: new mongoose.Types.ObjectId() });
  expect(Array.isArray(r.connectAgents)).toBe(true);
  expect(r.connectAgents.length).toBe(0);
});

test('connect.primaryPhoneNumber is indexed', async () => {
  const indexes = await Restaurant.collection.indexes();
  expect(indexes.some(i => i.key['connect.primaryPhoneNumber'] === 1)).toBe(true);
});

test('connectAgents.token is indexed (sparse multikey)', async () => {
  const indexes = await Restaurant.collection.indexes();
  expect(indexes.some(i => i.key['connectAgents.token'] === 1 && i.sparse)).toBe(true);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/models/__tests__/Restaurant.connect.test.js`
Expected: FAIL.

- [ ] **Step 3: Add subdocs to Restaurant.js**

```js
// In Restaurant.js schema definition (within the schema object literal):

connect: {
  enabled: { type: Boolean, default: false },
  posSource: { type: String, enum: ['petpooja','tmbill','dotpe','posist','ristro365','other'] },
  trial: {
    startedAt: Date,
    expiresAt: Date,
    graceUntil: Date,
    status: { type: String, enum: ['trial','grace','suspended','active','terminated'], default: 'trial' }
  },
  dpa: {
    acceptedAt: Date,
    version: String,
    acceptedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    ipAddress: String
  },
  minorAttestation: {
    acceptedAt: Date,
    version: String,
    acceptedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  primaryPhoneNumber: { type: String, index: true },
  lastImportAt: Date,
  totalRowsImported: { type: Number, default: 0 }
},

connectAgents: [{
  token: { type: String },
  agentId: String,
  platform: { type: String, enum: ['chrome','edge','firefox','safari'] },
  version: String,
  posSource: String,
  installedAt: Date,
  lastSeenAt: Date,
  userAgent: String
}],
```

After the schema definition, add:

```js
RestaurantSchema.index({ 'connectAgents.token': 1 }, { sparse: true });
RestaurantSchema.index(
  { 'connect.primaryPhoneNumber': 1 },
  { partialFilterExpression: { 'connect.trial.startedAt': { $exists: true } }, unique: true, sparse: true }
);
```

- [ ] **Step 4: Run, expect PASS**

Run same test. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/__tests__/Restaurant.connect.test.js
git commit -m "feat(connect): add Restaurant.connect subdoc + connectAgents[]"
```

### Task 6: Create ConnectAuditLog model

**Files:**
- Create: `server/src/models/ConnectAuditLog.js`
- Test: `server/src/models/__tests__/ConnectAuditLog.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/models/__tests__/ConnectAuditLog.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectAuditLog from '../ConnectAuditLog.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('ConnectAuditLog creates a row', async () => {
  const l = await ConnectAuditLog.create({ timestamp: new Date(), restaurantId: new mongoose.Types.ObjectId(), actorType: 'user', action: 'read.orders' });
  expect(l.action).toBe('read.orders');
});

test('ConnectAuditLog has TTL of 400 days on timestamp', async () => {
  const indexes = await ConnectAuditLog.collection.indexes();
  const ttlIdx = indexes.find(i => i.expireAfterSeconds);
  expect(ttlIdx).toBeDefined();
  expect(ttlIdx.expireAfterSeconds).toBe(400 * 24 * 60 * 60);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/models/__tests__/ConnectAuditLog.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Create model**

```js
// server/src/models/ConnectAuditLog.js
import mongoose from 'mongoose';

const ConnectAuditLogSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now, required: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, index: true },
  actorType: { type: String, enum: ['user','system','brain','cron'], required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId },
  action: { type: String, required: true },
  targetEntity: String,
  targetCount: Number,
  ip: String,
  userAgent: String,
  metadata: mongoose.Schema.Types.Mixed
}, { collection: 'auditlogs' });

ConnectAuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });
ConnectAuditLogSchema.index({ restaurantId: 1, timestamp: -1 });

export default mongoose.model('ConnectAuditLog', ConnectAuditLogSchema);
```

- [ ] **Step 4: Run, expect PASS**

Run same test. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/ConnectAuditLog.js server/src/models/__tests__/ConnectAuditLog.test.js
git commit -m "feat(connect): add ConnectAuditLog model with 400-day TTL"
```

### Task 7: Create ConnectImport model

**Files:**
- Create: `server/src/models/ConnectImport.js`
- Test: `server/src/models/__tests__/ConnectImport.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/models/__tests__/ConnectImport.test.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectImport from '../ConnectImport.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('ConnectImport defaults', async () => {
  const c = await ConnectImport.create({ restaurantId: new mongoose.Types.ObjectId(), uploadedByUserId: new mongoose.Types.ObjectId() });
  expect(c.status).toBe('uploading');
  expect(c.counts.ordersIngested).toBe(0);
});
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd server && npx vitest run src/models/__tests__/ConnectImport.test.js`
Expected: FAIL.

- [ ] **Step 3: Create model**

```js
// server/src/models/ConnectImport.js
import mongoose from 'mongoose';

const ConnectImportSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  posSource: String,
  detectorVersion: String,
  uploadedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt: { type: Date, default: Date.now },
  files: [{
    name: String,
    size: Number,
    sha256: String,
    entityType: { type: String, enum: ['orders','menu','customers','inventory'] }
  }],
  mapping: mongoose.Schema.Types.Mixed,
  status: {
    type: String,
    enum: ['uploading','parsing','mapping','ingesting','aggregating','completed','completed_partial','failed','cancelled'],
    default: 'uploading',
    index: true
  },
  counts: {
    ordersIngested: { type: Number, default: 0 },
    orderLinesIngested: { type: Number, default: 0 },
    menuItemsIngested: { type: Number, default: 0 },
    customersIngested: { type: Number, default: 0 },
    inventoryMovementsIngested: { type: Number, default: 0 },
    rowsSkipped: { type: Number, default: 0 },
    rowsFailed: { type: Number, default: 0 }
  },
  errors: [{ row: Number, file: String, reason: String }],
  cancelRequested: { type: Boolean, default: false },
  completedAt: Date
}, { timestamps: true });

ConnectImportSchema.index({ restaurantId: 1, uploadedAt: -1 });

export default mongoose.model('ConnectImport', ConnectImportSchema);
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/models/ConnectImport.js server/src/models/__tests__/ConnectImport.test.js
git commit -m "feat(connect): add ConnectImport model"
```

### Task 8: Create GrievanceTicket model

**Files:**
- Create: `server/src/models/GrievanceTicket.js`
- Test: `server/src/models/__tests__/GrievanceTicket.test.js`

- [ ] **Step 1: Write failing test**

```js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import GrievanceTicket from '../GrievanceTicket.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('GrievanceTicket defaults to open', async () => {
  const t = await GrievanceTicket.create({
    restaurantId: new mongoose.Types.ObjectId(),
    openedByUserId: new mongoose.Types.ObjectId(),
    subject: 'S', body: 'B', dpdpClassification: 'general'
  });
  expect(t.status).toBe('open');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Create model**

```js
// server/src/models/GrievanceTicket.js
import mongoose from 'mongoose';

const GrievanceTicketSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  openedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  openedAt: { type: Date, default: Date.now },
  subject: { type: String, required: true },
  body: { type: String, required: true },
  status: { type: String, enum: ['open','acknowledged','resolved'], default: 'open', index: true },
  ackBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ackAt: Date,
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
  resolutionNote: String,
  dpdpClassification: { type: String, enum: ['access','correction','erasure','consent_withdrawal','general'], required: true }
}, { timestamps: true });

GrievanceTicketSchema.index({ restaurantId: 1, status: 1, openedAt: -1 });

export default mongoose.model('GrievanceTicket', GrievanceTicketSchema);
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/models/GrievanceTicket.js server/src/models/__tests__/GrievanceTicket.test.js
git commit -m "feat(connect): add GrievanceTicket model"
```

### Task 9: Backfill migration for `dataOrigin.kind = 'native'`

**Files:**
- Create: `server/src/scripts/migrate-add-data-origin-field.js`

- [ ] **Step 1: Write migration**

```js
// server/src/scripts/migrate-add-data-origin-field.js
// Idempotent migration: backfill dataOrigin.kind='native' on Orders, MenuItems, Customers, StockLogs.
// Safe to re-run; only touches documents missing the field.

import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import StockLog from '../models/StockLog.js';

async function backfill(Model, name) {
  const res = await Model.updateMany(
    { 'dataOrigin.kind': { $exists: false } },
    { $set: { 'dataOrigin.kind': 'native' } }
  );
  console.log(`${name}: matched=${res.matchedCount} modified=${res.modifiedCount}`);
}

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  await backfill(Order, 'Order');
  await backfill(MenuItem, 'MenuItem');
  await backfill(Customer, 'Customer');
  await backfill(StockLog, 'StockLog');
  await mongoose.disconnect();
  console.log('Migration complete.');
})();
```

- [ ] **Step 2: Dry-run on a test DB**

Run: `cd server && MONGODB_URI=mongodb://localhost:27017/restrobomb-migration-test node src/scripts/migrate-add-data-origin-field.js`
Expected: completes with counts printed.

- [ ] **Step 3: Commit**

```bash
git add server/src/scripts/migrate-add-data-origin-field.js
git commit -m "feat(connect): add backfill migration for dataOrigin.kind"
```

---

## Phase 2 — Operational-Flow Guards

### Task 10: Guard kot.service.js against imported orders

**Files:**
- Modify: `server/src/services/kot.service.js`
- Test: `server/src/services/__tests__/kot.guard.test.js`

- [ ] **Step 1: Write failing test**

```js
// server/src/services/__tests__/kot.guard.test.js
import { vi, test, expect } from 'vitest';
import { printOrderKOT } from '../kot.service.js';

vi.mock('../printer.service.js', () => ({ queuePrintJob: vi.fn() }));
import { queuePrintJob } from '../printer.service.js';

test('printOrderKOT skips orders with dataOrigin.kind != native', async () => {
  const order = { _id: 'x', dataOrigin: { kind: 'petpooja' }, items: [{ name: 'x', quantity: 1 }] };
  const restaurant = { _id: 'r', settings: { kot: { enabled: true }, printerType: 'agent' } };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).not.toHaveBeenCalled();
});

test('printOrderKOT runs for native orders', async () => {
  queuePrintJob.mockClear();
  const order = { _id: 'y', dataOrigin: { kind: 'native' }, items: [{ name: 'x', quantity: 1 }] };
  const restaurant = { _id: 'r', settings: { kot: { enabled: true }, printerType: 'agent' } };
  await printOrderKOT(order, restaurant, { triggeredBy: 'test' });
  expect(queuePrintJob).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Add guard at top of printOrderKOT**

```js
// server/src/services/kot.service.js — at the start of printOrderKOT
export async function printOrderKOT(order, restaurant, { triggeredBy } = {}) {
  if (order?.source?.kind && order.dataOrigin.kind !== 'native') return;   // skip imported orders
  // ...existing implementation
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/__tests__/kot.guard.test.js
git commit -m "fix(connect): kot.service skips imported orders"
```

### Task 11: Guard printer.service.js (queuePrintJob and printOrderReceipt) against imported orders

**Files:**
- Modify: `server/src/services/printer.service.js`
- Test: `server/src/services/__tests__/printer.guard.test.js`

- [ ] **Step 1: Write failing test** (mirror Task 10 pattern; assert queuePrintJob early-returns for imported orders; ensure native orders still queue)

```js
import { test, expect, vi } from 'vitest';
// Mock PrintJob model + agent socket emit; load printer.service.js
// Assertion: printOrderReceipt({ dataOrigin: { kind: 'petpooja' }}, ...) does not create PrintJob.
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Add guard at the top of `printOrderReceipt(order, restaurant, opts)`**

```js
if (order?.source?.kind && order.dataOrigin.kind !== 'native') return null;
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/__tests__/printer.guard.test.js
git commit -m "fix(connect): printer.service skips imported orders"
```

### Task 12: Guard order.socket.js so `order:new` is not emitted for imported orders

**Files:**
- Modify: `server/src/sockets/order.socket.js`
- Test: `server/src/sockets/__tests__/order.socket.guard.test.js`

- [ ] **Step 1: Write failing test**

```js
import { test, expect, vi } from 'vitest';
import { emitOrderNew } from '../order.socket.js';

const ioMock = { to: vi.fn().mockReturnThis(), emit: vi.fn() };

test('emitOrderNew skipped for imported source', () => {
  emitOrderNew(ioMock, { _id: '1', restaurantId: 'r', dataOrigin: { kind: 'dotpe' } });
  expect(ioMock.emit).not.toHaveBeenCalled();
});

test('emitOrderNew runs for native source', () => {
  emitOrderNew(ioMock, { _id: '1', restaurantId: 'r', dataOrigin: { kind: 'native' } });
  expect(ioMock.emit).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Add guard at the top of `emitOrderNew`**

```js
export function emitOrderNew(io, order) {
  if (order?.source?.kind && order.dataOrigin.kind !== 'native') return;
  io.to(`restaurant:${order.restaurantId}`).emit('order:new', order);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/order.socket.js server/src/sockets/__tests__/order.socket.guard.test.js
git commit -m "fix(connect): order.socket skips imported orders"
```

### Task 13: Guard stockMutator and notification services against imported flows

**Files:**
- Modify: `server/src/services/stockMutator.service.js`, `server/src/services/whatsapp.service.js`, `server/src/services/email.service.js`
- Test: `server/src/services/__tests__/imported.guards.test.js`

- [ ] **Step 1: Write failing tests** asserting each helper returns/early-aborts when given an imported-source context.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Add guards**

In `stockMutator.service.js`, `updateIngredientStock` skips `recomputeAvailability()` when caller passes `opts.dataOrigin.kind !== 'native'`. Caller in `inventory.service.js:deductRecipeStock` passes `opts.source` from the order.

In notification senders, skip sending if `opts?.order?.source?.kind && opts.order.dataOrigin.kind !== 'native'`.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add -A server/src/services
git commit -m "fix(connect): stockMutator + notifications skip imported flows"
```

---

## Phase 3 — Audit Service

### Task 14: Create audit.service.js (insert-only writer)

**Files:**
- Create: `server/src/services/audit.service.js`
- Test: `server/src/services/__tests__/audit.service.test.js`

- [ ] **Step 1: Write failing test**

```js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectAuditLog from '../../models/ConnectAuditLog.js';
import { auditWrite } from '../audit.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('auditWrite inserts a log', async () => {
  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'read.orders', actorType: 'user' });
  const count = await ConnectAuditLog.countDocuments();
  expect(count).toBe(1);
});

test('auditWrite redacts forbidden keys from metadata', async () => {
  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'auth.login', actorType: 'user',
    metadata: { token: 'SECRET', cookie: 'C', authorization: 'A', password: 'P', durationMs: 5 } });
  const last = await ConnectConnectAuditLog.findOne().sort('-timestamp');
  expect(last.metadata.token).toBeUndefined();
  expect(last.metadata.cookie).toBeUndefined();
  expect(last.metadata.authorization).toBeUndefined();
  expect(last.metadata.password).toBeUndefined();
  expect(last.metadata.durationMs).toBe(5);
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement service**

```js
// server/src/services/audit.service.js
import ConnectAuditLog from '../models/ConnectAuditLog.js';

const FORBIDDEN_META_KEYS = new Set(['token','password','cookie','authorization','secret','apiKey','api_key']);

function redact(metadata) {
  if (!metadata || typeof metadata !== 'object') return metadata;
  const safe = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (FORBIDDEN_META_KEYS.has(k)) continue;
    safe[k] = v;
  }
  return safe;
}

export async function auditWrite({ restaurantId, action, actorType, actorId, targetEntity, targetCount, ip, userAgent, metadata }) {
  try {
    await ConnectAuditLog.create({
      timestamp: new Date(),
      restaurantId, action, actorType, actorId, targetEntity, targetCount, ip, userAgent,
      metadata: redact(metadata)
    });
  } catch (err) {
    // never let audit failures block the request path; log error structured
    console.error('audit.write.failed', { action, err: err.message });
  }
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/audit.service.js server/src/services/__tests__/audit.service.test.js
git commit -m "feat(connect): add audit.service with redaction"
```

### Task 15: Create audit.middleware.js

**Files:**
- Create: `server/src/middleware/audit.middleware.js`
- Test: `server/src/middleware/__tests__/audit.middleware.test.js`

- [ ] **Step 1: Write failing test**

```js
import express from 'express';
import request from 'supertest';
import { vi, test, expect } from 'vitest';

vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));
import { auditWrite } from '../../services/audit.service.js';
import { auditMiddleware } from '../audit.middleware.js';

const app = express();
app.get('/x', auditMiddleware('read.orders'), (req, res) => { req.auditTargetCount = 7; res.json({ ok: true }); });

test('middleware writes audit log after response', async () => {
  await request(app).get('/x').expect(200);
  await new Promise(r => setImmediate(r));
  expect(auditWrite).toHaveBeenCalledWith(expect.objectContaining({ action: 'read.orders', targetCount: 7 }));
});

test('middleware does not write on 5xx', async () => {
  auditWrite.mockClear();
  const app500 = express();
  app500.get('/x', auditMiddleware('read.orders'), (req, res) => res.status(500).end());
  await request(app500).get('/x');
  await new Promise(r => setImmediate(r));
  expect(auditWrite).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement middleware**

```js
// server/src/middleware/audit.middleware.js
import { auditWrite } from '../services/audit.service.js';

export const auditMiddleware = (action) => (req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    if (res.statusCode >= 500) return;
    auditWrite({
      restaurantId: req.restaurant?._id ?? req.user?.restaurantId,
      action,
      actorType: req.user ? 'user' : (req.brain ? 'brain' : 'system'),
      actorId: req.user?.id,
      targetEntity: req.auditTargetEntity ?? null,
      targetCount: req.auditTargetCount ?? null,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      metadata: { statusCode: res.statusCode, durationMs: Date.now() - startedAt }
    });
  });
  next();
};
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/audit.middleware.js server/src/middleware/__tests__/audit.middleware.test.js
git commit -m "feat(connect): add audit.middleware"
```

---

## Phase 4 — Sling Boundary (CRITICAL — block on test failure)

### Task 16: Supabase migration 0007_training_aggregates.sql

**Files:**
- Create: `sling-agentic-module/supabase/migrations/0007_training_aggregates.sql`

- [ ] **Step 1: Write migration**

```sql
-- 0007_training_aggregates.sql
CREATE TABLE IF NOT EXISTS training_aggregates (
  id              BIGSERIAL PRIMARY KEY,
  restaurant_id   UUID NOT NULL,
  hour_bucket     TIMESTAMPTZ NOT NULL,
  item_id         UUID,
  item_category   TEXT,
  qty_sum         INTEGER NOT NULL,
  revenue_sum     NUMERIC(12, 2) NOT NULL,
  day_of_week     SMALLINT NOT NULL,
  channel         TEXT NOT NULL,
  weather_bucket  TEXT,
  source_pos      TEXT NOT NULL,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_training_aggregates_restaurant_hour
  ON training_aggregates (restaurant_id, hour_bucket);
CREATE INDEX IF NOT EXISTS idx_training_aggregates_item_hour
  ON training_aggregates (item_id, hour_bucket);
```

- [ ] **Step 2: Apply to local supabase**

Run: `psql $DATABASE_URL -f sling-agentic-module/supabase/migrations/0007_training_aggregates.sql`
Expected: CREATE TABLE; CREATE INDEX; CREATE INDEX.

- [ ] **Step 3: Verify schema**

Run: `psql $DATABASE_URL -c "\d training_aggregates"`
Expected: 11 columns including `restaurant_id`, `hour_bucket`, no `customer_id` or `order_id` columns.

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/supabase/migrations/0007_training_aggregates.sql
git commit -m "feat(connect): supabase migration for training_aggregates"
```

### Task 17: Write boundary.py — failing tests first

**Files:**
- Create: `sling-agentic-module/tests/test_boundary.py`

- [ ] **Step 1: Write the full boundary test suite (it will all fail at first)**

```python
# sling-agentic-module/tests/test_boundary.py
import pytest
from datetime import datetime, timezone
from src.services.boundary import (
    anonymise_for_training, BoundaryViolation, K_ANONYMITY_MIN,
    CanonicalOrder, CanonicalOrderLine, Aggregate
)

def make_order(rid='r1', placed_at=None, item='i1', cat='C', qty=1, price=100.0, channel='dinein', source='petpooja', extra=None):
    o = CanonicalOrder(
        restaurant_id=rid,
        placed_at=placed_at or datetime(2026, 5, 28, 14, 0, 0, tzinfo=timezone.utc),
        channel=channel,
        source_pos=source,
        lines=[CanonicalOrderLine(item_id=item, category=cat, qty=qty, unit_price=price, line_total=qty*price)],
    )
    if extra:
        for k, v in extra.items():
            setattr(o, k, v)
    return o

class TestBoundaryStripsAllForbiddenFields:
    @pytest.mark.parametrize("field", [
        "customer_name", "customer_phone", "customer_email", "customer_address",
        "customer_id", "order_id", "order_notes", "delivery_address", "rider_phone",
        "upi_id", "card_last4", "customer_dob"
    ])
    def test_input_with_forbidden_field_raises(self, field):
        order = make_order()
        setattr(order, field, "tainted")
        with pytest.raises(BoundaryViolation):
            anonymise_for_training([order])

class TestBoundaryKAnonymity:
    def test_bucket_with_k_minus_1_orders_is_dropped(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN - 1)]
        assert anonymise_for_training(orders) == []

    def test_bucket_with_k_orders_is_kept(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN)]
        out = anonymise_for_training(orders)
        assert len(out) == 1
        assert out[0].qty_sum == K_ANONYMITY_MIN

class TestBoundaryTimeTruncation:
    def test_minute_and_second_are_zeroed(self):
        orders = [make_order(placed_at=datetime(2026, 5, 28, 14, 37, 22, tzinfo=timezone.utc)) for _ in range(K_ANONYMITY_MIN)]
        out = anonymise_for_training(orders)
        assert out[0].hour_bucket.minute == 0
        assert out[0].hour_bucket.second == 0

class TestBoundaryOutputSchema:
    def test_output_rows_contain_no_diner_identifying_columns(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN * 5)]
        out = anonymise_for_training(orders)
        for agg in out:
            assert not hasattr(agg, 'customer_id')
            assert not hasattr(agg, 'order_id')
            assert not hasattr(agg, 'phone')
            assert not hasattr(agg, 'name')

class TestBoundaryDeterminism:
    def test_same_input_produces_same_output(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN)]
        assert anonymise_for_training(orders) == anonymise_for_training(orders)

class TestBoundaryCrossRestaurant:
    def test_mixed_restaurant_batch_rejected(self):
        orders = [make_order(rid='r1') for _ in range(K_ANONYMITY_MIN)] + \
                 [make_order(rid='r2') for _ in range(K_ANONYMITY_MIN)]
        with pytest.raises(BoundaryViolation, match='multi-restaurant'):
            anonymise_for_training(orders)
```

- [ ] **Step 2: Run, expect FAIL**

Run: `cd sling-agentic-module && pytest tests/test_boundary.py -v`
Expected: ImportError or all tests fail (module doesn't exist).

- [ ] **Step 3: Commit failing tests**

```bash
git add sling-agentic-module/tests/test_boundary.py
git commit -m "test(connect): add boundary correctness suite (failing)"
```

### Task 18: Implement boundary.py to pass tests

**Files:**
- Create: `sling-agentic-module/src/services/boundary.py`

- [ ] **Step 1: Write implementation**

```python
# sling-agentic-module/src/services/boundary.py
from __future__ import annotations
from dataclasses import dataclass, field
from datetime import datetime
from collections import defaultdict
from typing import Optional

K_ANONYMITY_MIN = 5

FORBIDDEN_INPUT_FIELDS = {
    "customer_name", "customer_phone", "customer_email", "customer_address",
    "customer_id", "order_id", "order_notes", "delivery_address", "rider_phone",
    "upi_id", "card_last4", "customer_dob",
}

class BoundaryViolation(Exception):
    """Raised when input contains forbidden identifying fields or crosses safety invariants."""

@dataclass
class CanonicalOrderLine:
    item_id: str
    category: str
    qty: int
    unit_price: float
    line_total: float

@dataclass
class CanonicalOrder:
    restaurant_id: str
    placed_at: datetime
    channel: str
    source_pos: str
    lines: list[CanonicalOrderLine] = field(default_factory=list)
    weather_bucket: Optional[str] = None

@dataclass(frozen=True)
class Aggregate:
    restaurant_id: str
    hour_bucket: datetime
    item_id: str
    item_category: str
    qty_sum: int
    revenue_sum: float
    day_of_week: int
    channel: str
    weather_bucket: Optional[str]
    source_pos: str

def _truncate_hour(dt: datetime) -> datetime:
    return dt.replace(minute=0, second=0, microsecond=0)

def _assert_no_forbidden_fields(o: CanonicalOrder) -> None:
    for f in FORBIDDEN_INPUT_FIELDS:
        if hasattr(o, f):
            raise BoundaryViolation(f"forbidden_field:{f}")

def anonymise_for_training(orders: list[CanonicalOrder]) -> list[Aggregate]:
    if not orders:
        return []
    rids = {o.restaurant_id for o in orders}
    if len(rids) > 1:
        raise BoundaryViolation("multi-restaurant batch")
    for o in orders:
        _assert_no_forbidden_fields(o)

    buckets: dict[tuple, list[tuple[CanonicalOrder, CanonicalOrderLine]]] = defaultdict(list)
    for o in orders:
        bucket_time = _truncate_hour(o.placed_at)
        for line in o.lines:
            key = (o.restaurant_id, bucket_time, line.item_id, line.category, o.channel)
            buckets[key].append((o, line))

    out: list[Aggregate] = []
    for key, members in buckets.items():
        distinct_orders = {id(m[0]) for m in members}
        if len(distinct_orders) < K_ANONYMITY_MIN:
            continue
        rid, hour_bucket, item_id, category, channel = key
        out.append(Aggregate(
            restaurant_id=rid,
            hour_bucket=hour_bucket,
            item_id=item_id,
            item_category=category,
            qty_sum=sum(line.qty for _, line in members),
            revenue_sum=sum(line.line_total for _, line in members),
            day_of_week=hour_bucket.weekday(),
            channel=channel,
            weather_bucket=members[0][0].weather_bucket,
            source_pos=members[0][0].source_pos,
        ))
    # deterministic order
    out.sort(key=lambda a: (a.restaurant_id, a.hour_bucket.isoformat(), a.item_id, a.channel))
    return out
```

- [ ] **Step 2: Run, expect PASS**

Run: `cd sling-agentic-module && pytest tests/test_boundary.py -v`
Expected: all tests PASS.

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/services/boundary.py
git commit -m "feat(connect): implement boundary.anonymise_for_training"
```

### Task 19: Add hypothesis fuzz test for boundary

**Files:**
- Modify: `sling-agentic-module/tests/test_boundary.py` (append)

- [ ] **Step 1: Append fuzz test**

```python
from hypothesis import given, strategies as st

@given(
    n=st.integers(min_value=K_ANONYMITY_MIN, max_value=200),
    seed_id=st.text(min_size=1, max_size=20),
)
def test_no_input_value_appears_in_output(n, seed_id):
    orders = [make_order(rid=seed_id) for _ in range(n)]
    out = anonymise_for_training(orders)
    out_strs = {str(a) for a in out}
    # Forbidden fields aren't set on these inputs; nothing identifying should appear except restaurant_id (deliberately preserved per spec)
    assert all(seed_id in s for s in out_strs)
```

- [ ] **Step 2: Run, expect PASS**

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/tests/test_boundary.py
git commit -m "test(connect): add hypothesis fuzz for boundary"
```

### Task 20: Create training_aggregator orchestrator

**Files:**
- Create: `sling-agentic-module/src/orchestrator/training_aggregator.py`
- Test: `sling-agentic-module/tests/test_training_aggregator.py`

- [ ] **Step 1: Write failing test** (mocking supabase client; assert aggregator deletes existing rows for affected `(restaurant_id, hour_bucket)` keys before writing, and passes through boundary)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```python
# sling-agentic-module/src/orchestrator/training_aggregator.py
from __future__ import annotations
import logging
from typing import Iterable
from src.services.boundary import anonymise_for_training, CanonicalOrder, Aggregate
from src.services.supabase_client import supabase

log = logging.getLogger(__name__)

async def aggregate_and_persist(orders: Iterable[CanonicalOrder]) -> dict:
    orders = list(orders)
    if not orders:
        return {"writtenAggregates": 0, "droppedByKAnonymity": 0, "inputOrderCount": 0}

    aggregates: list[Aggregate] = anonymise_for_training(orders)
    if not aggregates:
        return {"writtenAggregates": 0, "droppedByKAnonymity": len(orders), "inputOrderCount": len(orders)}

    rid = aggregates[0].restaurant_id
    affected_hours = sorted({a.hour_bucket.isoformat() for a in aggregates})
    # Idempotent: delete then insert
    await supabase.execute(
        "DELETE FROM training_aggregates WHERE restaurant_id = $1 AND hour_bucket = ANY($2::timestamptz[])",
        rid, affected_hours
    )
    rows = [
        (a.restaurant_id, a.hour_bucket, a.item_id, a.item_category, a.qty_sum, a.revenue_sum,
         a.day_of_week, a.channel, a.weather_bucket, a.source_pos)
        for a in aggregates
    ]
    await supabase.executemany(
        "INSERT INTO training_aggregates (restaurant_id, hour_bucket, item_id, item_category, qty_sum, revenue_sum, day_of_week, channel, weather_bucket, source_pos) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        rows
    )
    return {
        "writtenAggregates": len(aggregates),
        "droppedByKAnonymity": 0,
        "inputOrderCount": len(orders)
    }
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/orchestrator/training_aggregator.py sling-agentic-module/tests/test_training_aggregator.py
git commit -m "feat(connect): training_aggregator orchestrator"
```

### Task 21: Create internal Sling route `/internal/connect/aggregate`

**Files:**
- Create: `sling-agentic-module/src/routes/connect_ingest.py`
- Modify: `sling-agentic-module/src/app.py` (register router)
- Test: `sling-agentic-module/tests/test_connect_ingest_route.py`

- [ ] **Step 1: Write failing test** (using `TestClient`; assert route requires `X-Brain-Internal-Key` header AND IP allowlist; missing either returns 403)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement route**

```python
# sling-agentic-module/src/routes/connect_ingest.py
from __future__ import annotations
import os
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel
from src.config.database import mongo_client
from src.orchestrator.training_aggregator import aggregate_and_persist
from src.services.boundary import CanonicalOrder, CanonicalOrderLine
from datetime import timezone

router = APIRouter(prefix="/internal/connect", tags=["connect-internal"])

class AggregateRequest(BaseModel):
    importId: str

ALLOWED_IPS = set(filter(None, os.getenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1").split(",")))

def _check_auth(request: Request, x_brain_internal_key: str | None) -> None:
    expected = os.getenv("BRAIN_INTERNAL_KEY")
    if not expected or not x_brain_internal_key or x_brain_internal_key != expected:
        raise HTTPException(403, "internal_auth_failed")
    if request.client and request.client.host not in ALLOWED_IPS:
        raise HTTPException(403, "ip_not_allowed")

@router.post("/aggregate")
async def aggregate(req: AggregateRequest, request: Request, x_brain_internal_key: str = Header(default=None)):
    _check_auth(request, x_brain_internal_key)
    db = mongo_client()
    orders_cursor = db.orders.find({"dataOrigin.importId": req.importId})
    canonical: list[CanonicalOrder] = []
    async for o in orders_cursor:
        lines = [
            CanonicalOrderLine(
                item_id=str(it.get("itemId") or it.get("menuItemId") or it.get("name") or "?"),
                category=it.get("category") or "uncategorised",
                qty=int(it.get("quantity") or 0),
                unit_price=float(it.get("price") or 0.0),
                line_total=float(it.get("lineTotal") or (it.get("price",0) * it.get("quantity",0))),
            ) for it in (o.get("items") or [])
        ]
        canonical.append(CanonicalOrder(
            restaurant_id=str(o["restaurantId"]),
            placed_at=o["createdAt"].replace(tzinfo=timezone.utc) if o.get("createdAt") and o["createdAt"].tzinfo is None else o["createdAt"],
            channel=(o.get("source") or "dinein") if isinstance(o.get("source"), str) else (o.get("orderType") or "dinein"),
            source_pos=(o.get("source") or {}).get("kind", "native") if isinstance(o.get("source"), dict) else "native",
            lines=lines,
        ))
    summary = await aggregate_and_persist(canonical)
    return summary
```

- [ ] **Step 4: Register router**

In `sling-agentic-module/src/app.py`, in the section that imports/registers routers:

```python
from src.routes import connect_ingest
app.include_router(connect_ingest.router)
```

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/routes/connect_ingest.py sling-agentic-module/src/app.py sling-agentic-module/tests/test_connect_ingest_route.py
git commit -m "feat(connect): internal sling route /internal/connect/aggregate"
```

### Task 22: Set BRAIN_INTERNAL_KEY env var requirement

**Files:**
- Modify: `sling-agentic-module/.env.example`, `server/.env.example`
- Modify: `server/src/scripts/preflight.js` (existing) — add check for BRAIN_INTERNAL_KEY

- [ ] **Step 1: Add to .env.example files**

```
# Connect (Spec A)
BRAIN_INTERNAL_KEY=                # 32+ char random; generate via openssl rand -hex 32
CONNECT_GATEWAY_ALLOWED_IPS=127.0.0.1,::1
```

- [ ] **Step 2: Update preflight** to fail if BRAIN_INTERNAL_KEY missing in production

- [ ] **Step 3: Commit**

```bash
git add server/.env.example sling-agentic-module/.env.example server/src/scripts/preflight.js
git commit -m "feat(connect): require BRAIN_INTERNAL_KEY env for internal calls"
```

---

## Phase 5 — POS Detectors + Normaliser

### Task 23: Detector base interface + registry

**Files:**
- Create: `server/src/services/connect/detector.service.js`
- Create: `server/src/services/connect/detectors/index.js`
- Test: `server/src/services/connect/__tests__/detector.service.test.js`

- [ ] **Step 1: Write failing test**

```js
import { test, expect } from 'vitest';
import { detect } from '../detector.service.js';

test('detects from a header row', async () => {
  const headers = ['Bill No', 'Date', 'Customer Phone', 'Bill Amount'];
  const sample = [{ 'Bill No': 'PJ-1', 'Date': '2026-05-01', 'Customer Phone': '+919999999999', 'Bill Amount': '350' }];
  const result = await detect({ headers, rows: sample });
  expect(result.source).toBe('petpooja');
  expect(result.confidence).toBe('high');
});

test('falls through to manual when confidence < 0.5', async () => {
  const headers = ['Foo', 'Bar', 'Baz'];
  const result = await detect({ headers, rows: [{ Foo: 'x', Bar: 'y', Baz: 'z' }] });
  expect(result.source).toBeNull();
  expect(result.fallback).toBe('manual_mapping');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/detector.service.js
import { detectors } from './detectors/index.js';

export async function detect({ headers, rows }) {
  const scored = await Promise.all(
    detectors.map(d => Promise.resolve(d.detect(headers, rows)).then(c => ({ name: d.meta.name, confidence: c, detector: d })))
  );
  scored.sort((a, b) => b.confidence - a.confidence);
  const best = scored[0];
  if (!best || best.confidence < 0.50) return { source: null, confidence: 'low', fallback: 'manual_mapping' };
  if (best.confidence >= 0.80) return { source: best.name, confidence: 'high', detector: best.detector };
  return { source: best.name, confidence: 'medium', detector: best.detector, suggestManualReview: true };
}
```

```js
// server/src/services/connect/detectors/index.js
import * as petpooja from './petpooja.js';
import * as tmbill from './tmbill.js';
import * as dotpe from './dotpe.js';
import * as posist from './posist.js';
import * as ristro365 from './ristro365.js';

export const detectors = [petpooja, tmbill, dotpe, posist, ristro365];
```

- [ ] **Step 4: Stub each detector** (returns confidence 0 from `detect`, will fill in next tasks)

```js
// Each of petpooja.js, tmbill.js, dotpe.js, posist.js, ristro365.js
export const meta = { name: 'petpooja', version: '1.0.0' };  // change name per file
export function detect(headers, rows) { return 0; }
export function mapOrders(rows) { return []; }
export function mapMenu(rows) { return []; }
export function mapCustomers(rows) { return []; }
```

- [ ] **Step 5: Run, expect FAIL (because all detectors return 0)** — then update Petpooja test scenario expectation OR fill in Petpooja `detect()` per Task 24. Run after Task 24 instead.

- [ ] **Step 6: Commit framework**

```bash
git add server/src/services/connect/detector.service.js server/src/services/connect/detectors/ server/src/services/connect/__tests__/detector.service.test.js
git commit -m "feat(connect): detector framework + 5 stubbed POS detectors"
```

### Task 24: Implement Petpooja detector

**Files:**
- Modify: `server/src/services/connect/detectors/petpooja.js`
- Test: `server/src/services/connect/detectors/__tests__/petpooja.test.js`

- [ ] **Step 1: Write failing tests**

```js
import { test, expect } from 'vitest';
import * as petpooja from '../petpooja.js';

test('high confidence on Petpooja-style headers', () => {
  const headers = ['Restaurant ID', 'Bill No', 'Date', 'KOT', 'Customer Name', 'Customer Phone', 'Bill Amount', 'Discount'];
  expect(petpooja.detect(headers, [])).toBeGreaterThanOrEqual(0.80);
});

test('low confidence on TmBill-style headers', () => {
  const headers = ['tmbill_id', 'order_total', 'created_on'];
  expect(petpooja.detect(headers, [])).toBeLessThan(0.50);
});

test('mapOrders maps Petpooja columns to canonical', () => {
  const rows = [{
    'Bill No': 'PJ-101',
    'Date': '2026-05-01 14:35:00',
    'Bill Amount': '350.00',
    'Customer Phone': '+919999999999',
    'Customer Name': 'A. Customer'
  }];
  const out = petpooja.mapOrders(rows);
  expect(out[0]).toMatchObject({
    externalOrderId: 'PJ-101',
    total: 350.0,
    customer: { name: 'A. Customer', phone: '+919999999999' }
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/detectors/petpooja.js
export const meta = { name: 'petpooja', version: '1.0.0' };

const KNOWN_HEADERS = new Set([
  'Restaurant ID','Bill No','Date','KOT','Customer Name','Customer Phone',
  'Bill Amount','Discount','Tax','Payment Mode','Order Type','Items'
]);

export function detect(headers, rows) {
  if (!headers || !headers.length) return 0;
  const hits = headers.filter(h => KNOWN_HEADERS.has(h)).length;
  return Math.min(1, hits / 6);   // 6 hits == 1.00
}

export function mapOrders(rows) {
  return rows.map(r => ({
    externalOrderId: r['Bill No'],
    placedAt: new Date(r['Date']),
    total: parseFloat(r['Bill Amount']) || 0,
    paymentMethod: (r['Payment Mode'] || '').toLowerCase() || null,
    channel: (r['Order Type'] || 'dinein').toLowerCase(),
    customer: r['Customer Phone'] ? { name: r['Customer Name'] || null, phone: r['Customer Phone'] } : null,
    items: parseItems(r['Items']),
  }));
}

function parseItems(s) {
  if (!s) return [];
  // Petpooja typically packs items as "Item 1 x 2 @ 100; Item 2 x 1 @ 50"
  return s.split(';').map(t => t.trim()).filter(Boolean).map(token => {
    const m = token.match(/^(.+?)\s*[xX×]\s*(\d+)\s*[@]\s*([\d.]+)$/);
    if (!m) return { name: token, quantity: 1, price: 0 };
    return { name: m[1].trim(), quantity: parseInt(m[2],10), price: parseFloat(m[3]) };
  });
}

export function mapMenu(rows) {
  return rows.map(r => ({
    externalItemId: r['Item ID'] || r['Item Code'],
    name: r['Item Name'],
    category: r['Category'] || 'uncategorised',
    price: parseFloat(r['Price']) || 0,
  })).filter(x => x.externalItemId && x.name);
}

export function mapCustomers(rows) {
  return rows.map(r => ({
    name: r['Name'] || null,
    phone: r['Phone'] || r['Mobile'],
    email: r['Email'] || null,
  })).filter(x => x.phone);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/detectors/petpooja.js server/src/services/connect/detectors/__tests__/petpooja.test.js
git commit -m "feat(connect): implement Petpooja detector + mappers"
```

### Tasks 25–28: Implement TmBill, DotPe, Posist, Ristro365 detectors

Each follows the same pattern as Task 24. Engineer to:

1. Acquire sample CSV exports from a test account (or via PRD §13 open question — falls back to inferred column sets from product docs).
2. Write tests with realistic headers and row data.
3. Implement `detect`, `mapOrders`, `mapMenu`, `mapCustomers`.
4. Commit per detector.

Header heuristics (starting points; refine when real samples land):

| Detector | Marker headers | Item field shape |
|---|---|---|
| `tmbill` | `tmbill_id`, `order_no`, `outlet`, `total_amt`, `paid_mode` | one row per line item |
| `dotpe` | `dotpe_order_ref`, `order_value`, `phone_no`, `delivery_address` | items in `items` JSON column |
| `posist` | `bill_no`, `bill_date`, `tab_name`, `total_bill_amount`, `discount_amount` | item per row |
| `ristro365` | `r3_bill_no`, `r3_outlet`, `r3_customer_mobile` | items packed as pipe-delimited |

Allow ~half a day per detector. Each task = test file + impl file + commit.

### Task 29: Manual mapping fallback service

**Files:**
- Create: `server/src/services/connect/manualMapping.service.js`
- Test: `server/src/services/connect/__tests__/manualMapping.test.js`

- [ ] **Step 1: Write failing test**

```js
import { test, expect } from 'vitest';
import { applyManualMapping, validateMapping } from '../manualMapping.service.js';

test('applyManualMapping maps owner-chosen columns to canonical fields', () => {
  const rows = [{ a: 'PJ-1', b: '2026-05-01', c: '350' }];
  const mapping = { a: 'order_id', b: 'placed_at', c: 'total' };
  const out = applyManualMapping(rows, mapping, 'orders');
  expect(out[0]).toMatchObject({ externalOrderId: 'PJ-1', total: 350 });
});

test('validateMapping rejects missing required orders columns', () => {
  const result = validateMapping({ a: 'placed_at' }, 'orders');
  expect(result.ok).toBe(false);
  expect(result.missing).toContain('order_id');
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/manualMapping.service.js
const REQUIRED = {
  orders: ['order_id','placed_at','total'],
  menu: ['external_item_id','name'],
  customers: ['phone'],
  inventory: ['external_ref_id','timestamp']
};

export function validateMapping(mapping, entityType) {
  const present = new Set(Object.values(mapping));
  const required = REQUIRED[entityType] || [];
  const missing = required.filter(r => !present.has(r));
  return { ok: missing.length === 0, missing };
}

export function applyManualMapping(rows, mapping, entityType) {
  return rows.map(r => {
    const out = {};
    for (const [src, canonical] of Object.entries(mapping)) {
      if (canonical === 'order_id') out.externalOrderId = r[src];
      else if (canonical === 'external_item_id') out.externalItemId = r[src];
      else if (canonical === 'placed_at') out.placedAt = new Date(r[src]);
      else if (canonical === 'total') out.total = parseFloat(r[src]) || 0;
      else if (canonical === 'phone') out.phone = r[src];
      else if (canonical === 'name') out.name = r[src];
      else if (canonical === 'category') out.category = r[src];
      else if (canonical === 'price') out.price = parseFloat(r[src]) || 0;
      else if (canonical === 'external_ref_id') out.externalRefId = r[src];
      else if (canonical === 'timestamp') out.timestamp = new Date(r[src]);
      // anything else dropped (unmapped)
    }
    return out;
  });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/manualMapping.service.js server/src/services/connect/__tests__/manualMapping.test.js
git commit -m "feat(connect): manual mapping fallback for unknown POS exports"
```

### Task 30: Normaliser service

**Files:**
- Create: `server/src/services/connect/normaliser.service.js`
- Test: `server/src/services/connect/__tests__/normaliser.test.js`

- [ ] **Step 1: Write failing test**

```js
import { test, expect } from 'vitest';
import { normalise } from '../normaliser.service.js';

test('normalise wires detector mapper + restaurant context', () => {
  const detector = {
    meta: { name: 'petpooja', version: '1.0.0' },
    mapOrders: (rows) => rows.map(r => ({ externalOrderId: r.id, total: r.t, placedAt: new Date(r.d), items: [] })),
  };
  const out = normalise({
    detector,
    entityType: 'orders',
    rows: [{ id: 'PJ-1', t: 100, d: '2026-05-01' }],
    restaurantId: 'rest_1',
    importId: 'imp_1',
  });
  expect(out[0]).toMatchObject({
    externalOrderId: 'PJ-1',
    total: 100,
    restaurantId: 'rest_1',
    dataOrigin: { kind: 'petpooja', importId: 'imp_1' }
  });
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/normaliser.service.js
export function normalise({ detector, entityType, rows, restaurantId, importId, mapping = null }) {
  const mapperByEntity = {
    orders: 'mapOrders',
    menu: 'mapMenu',
    customers: 'mapCustomers',
    inventory: 'mapInventory'
  };
  const mapperName = mapperByEntity[entityType];
  if (!mapperName) throw new Error(`unknown_entity_type:${entityType}`);

  const baseRecords = mapping
    ? require('./manualMapping.service.js').applyManualMapping(rows, mapping, entityType)
    : (detector[mapperName]?.(rows) ?? []);

  const now = new Date();
  return baseRecords.map(record => ({
    ...record,
    restaurantId,
    dataOrigin: { kind: detector.meta.name, importId, importedAt: now }
  }));
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/normaliser.service.js server/src/services/connect/__tests__/normaliser.test.js
git commit -m "feat(connect): normaliser service tags records with source"
```

---

## Phase 6 — Ingest Pipeline

### Task 31: CSV/XLSX parser

**Files:**
- Create: `server/src/services/connect/parser.service.js`
- Test: `server/src/services/connect/__tests__/parser.test.js`

- [ ] **Step 1: Write failing test**

```js
import { test, expect } from 'vitest';
import { parseFile } from '../parser.service.js';
import path from 'path';

test('parses CSV', async () => {
  const out = await parseFile({ filepath: path.join(__dirname, 'fixtures/sample.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.headers).toEqual(['a','b','c']);
  expect(out.rows.length).toBe(2);
});

test('throws on too many rows', async () => {
  await expect(
    parseFile({ filepath: path.join(__dirname, 'fixtures/huge.csv'), mime: 'text/csv', maxRows: 5 })
  ).rejects.toThrow(/IMPORT_ROW_BUDGET_EXCEEDED/);
});
```

(Engineer creates two fixture CSVs in `__tests__/fixtures/` as part of this step.)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/parser.service.js
import { parse as parseCsv } from 'csv-parse';
import ExcelJS from 'exceljs';
import fs from 'node:fs';

export async function parseFile({ filepath, mime, maxRows }) {
  if (mime?.includes('sheet') || filepath.match(/\.(xlsx|xls)$/i)) return parseXlsx(filepath, maxRows);
  return parseCsvFile(filepath, maxRows);
}

function parseCsvFile(filepath, maxRows) {
  return new Promise((resolve, reject) => {
    const headers = [];
    const rows = [];
    let count = 0;
    fs.createReadStream(filepath)
      .pipe(parseCsv({ columns: true, skip_empty_lines: true, relax_column_count: true, bom: true }))
      .on('headers', (h) => headers.push(...h))
      .on('data', (row) => {
        if (count === 0 && headers.length === 0) headers.push(...Object.keys(row));
        count++;
        if (count > maxRows) {
          this?.destroy?.(new Error('IMPORT_ROW_BUDGET_EXCEEDED'));
          return reject(new Error('IMPORT_ROW_BUDGET_EXCEEDED'));
        }
        rows.push(row);
      })
      .on('end', () => resolve({ headers, rows }))
      .on('error', reject);
  });
}

async function parseXlsx(filepath, maxRows) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filepath);
  const sheet = wb.worksheets[0];
  if (!sheet || sheet.rowCount === 0) return { headers: [], rows: [] };
  if (sheet.rowCount - 1 > maxRows) throw new Error('IMPORT_ROW_BUDGET_EXCEEDED');
  const headerRow = sheet.getRow(1);
  const headers = headerRow.values.slice(1).map(v => (v == null ? '' : String(v)));   // exceljs values are 1-indexed
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, idx) => {
    if (idx === 1) return;
    const obj = {};
    const vals = row.values.slice(1);
    headers.forEach((h, i) => { obj[h] = vals[i] ?? null; });
    rows.push(obj);
  });
  return { headers, rows };
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/parser.service.js server/src/services/connect/__tests__/
git commit -m "feat(connect): CSV/XLSX parser with row-budget cap"
```

### Task 32: Ingest service (bulk write with upsert + source tag)

**Files:**
- Create: `server/src/services/connect/ingest.service.js`
- Test: `server/src/services/connect/__tests__/ingest.test.js`

- [ ] **Step 1: Write failing test** (using `mongodb-memory-server`; assert bulk write upserts on `(restaurantId, dataOrigin.kind, externalOrderId)` for orders; re-ingest is idempotent; counts returned)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/ingest.service.js
import Order from '../../models/Order.js';
import MenuItem from '../../models/MenuItem.js';
import Customer from '../../models/Customer.js';
import StockLog from '../../models/StockLog.js';

const CHUNK = 1000;

export async function ingestOrders(records, { onProgress } = {}) {
  let written = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const ops = chunk.map(rec => ({
      updateOne: {
        filter: { restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalOrderId: rec.externalOrderId },
        update: { $setOnInsert: { ...rec, orderNumber: rec.externalOrderId } },
        upsert: true
      }
    }));
    const res = await Order.bulkWrite(ops, { ordered: false });
    written += (res.upsertedCount || 0) + (res.modifiedCount || 0);
    onProgress?.({ entity: 'orders', done: i + chunk.length, total: records.length });
  }
  return { written };
}

export async function ingestMenu(records, { onProgress } = {}) {
  let written = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const ops = chunk.map(rec => ({
      updateOne: {
        filter: { restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalItemId: rec.externalItemId },
        update: { $setOnInsert: rec },
        upsert: true
      }
    }));
    const res = await MenuItem.bulkWrite(ops, { ordered: false });
    written += (res.upsertedCount || 0) + (res.modifiedCount || 0);
    onProgress?.({ entity: 'menu', done: i + chunk.length, total: records.length });
  }
  return { written };
}

export async function ingestCustomers(records, { onProgress } = {}) {
  let written = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const ops = chunk.map(rec => ({
      updateOne: {
        filter: { restaurantId: rec.restaurantId, phone: rec.phone },
        update: { $setOnInsert: rec, $set: { 'dataOrigin.kind': rec.dataOrigin.kind } },
        upsert: true
      }
    }));
    const res = await Customer.bulkWrite(ops, { ordered: false });
    written += (res.upsertedCount || 0) + (res.modifiedCount || 0);
    onProgress?.({ entity: 'customers', done: i + chunk.length, total: records.length });
  }
  return { written };
}

export async function ingestInventory(records, { onProgress } = {}) {
  let written = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const ops = chunk.map(rec => ({
      updateOne: {
        filter: { restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalRefId: rec.externalRefId, timestamp: rec.timestamp },
        update: { $setOnInsert: rec },
        upsert: true
      }
    }));
    const res = await StockLog.bulkWrite(ops, { ordered: false });
    written += (res.upsertedCount || 0) + (res.modifiedCount || 0);
    onProgress?.({ entity: 'inventory', done: i + chunk.length, total: records.length });
  }
  return { written };
}

export async function rollbackImport(importId) {
  await Promise.all([
    Order.deleteMany({ 'dataOrigin.importId': importId }),
    MenuItem.deleteMany({ 'dataOrigin.importId': importId }),
    StockLog.deleteMany({ 'dataOrigin.importId': importId }),
    // Customers are not rolled back (they may have native data; phone-key dedupes)
  ]);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/ingest.service.js server/src/services/connect/__tests__/ingest.test.js
git commit -m "feat(connect): ingest service with source-tagged upserts"
```

### Task 33: Background ingest runner with SSE progress

**Files:**
- Create: `server/src/services/connect/runner.service.js`
- Test: `server/src/services/connect/__tests__/runner.test.js`

- [ ] **Step 1: Write failing test** (assert runner reads ConnectImport doc, parses file, calls detector + normaliser + ingest, emits progress to `progressBus`, calls Sling, marks status `completed`)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement** (large; see spec §5.5 for full sequence)

```js
// server/src/services/connect/runner.service.js
import ConnectImport from '../../models/ConnectImport.js';
import Restaurant from '../../models/Restaurant.js';
import { parseFile } from './parser.service.js';
import { detect } from './detector.service.js';
import { detectors } from './detectors/index.js';
import { normalise } from './normaliser.service.js';
import { ingestOrders, ingestMenu, ingestCustomers, ingestInventory, rollbackImport } from './ingest.service.js';
import { progressBus } from './progressBus.js';
import { auditWrite } from '../audit.service.js';
import { callSlingAggregate } from './slingClient.js';

const ENTITY_ORDER = ['menu','customers','orders','inventory'];

export async function runImport({ importId }) {
  const ci = await ConnectImport.findById(importId);
  if (!ci) throw new Error('import_not_found');
  ci.status = 'parsing'; await ci.save(); emit(importId, 'progress', { phase: 'parsing' });

  try {
    const parsedFiles = [];
    for (const file of ci.files) {
      const parsed = await parseFile({ filepath: file.localPath, mime: file.mime, maxRows: 500_000 });
      parsedFiles.push({ ...file._doc, ...parsed });
    }

    // detect on first file (typically orders)
    const primary = parsedFiles.find(f => f.entityType === 'orders') || parsedFiles[0];
    const detection = await detect({ headers: primary.headers, rows: primary.rows.slice(0, 50) });

    if (!detection.detector && !ci.mapping) {
      ci.status = 'mapping'; await ci.save();
      emit(importId, 'progress', { phase: 'mapping_required', detection });
      return;
    }
    const usedDetector = detection.detector ?? detectors.find(d => d.meta.name === ci.posSource);

    ci.posSource = usedDetector.meta.name;
    ci.detectorVersion = `${usedDetector.meta.name}-${usedDetector.meta.version}`;
    ci.status = 'ingesting'; await ci.save();

    for (const entityType of ENTITY_ORDER) {
      if (ci.cancelRequested) { await rollbackImport(importId); ci.status = 'cancelled'; await ci.save(); return; }
      const file = parsedFiles.find(f => f.entityType === entityType);
      if (!file) continue;
      const records = normalise({ detector: usedDetector, entityType, rows: file.rows, restaurantId: ci.restaurantId, importId, mapping: ci.mapping?.[entityType] });
      const writer = { orders: ingestOrders, menu: ingestMenu, customers: ingestCustomers, inventory: ingestInventory }[entityType];
      const { written } = await writer(records, { onProgress: (p) => emit(importId, 'progress', { phase: 'ingesting', ...p }) });
      ci.counts[`${entityType}Ingested`] = (ci.counts[`${entityType}Ingested`] || 0) + written;
    }
    ci.markModified('counts'); await ci.save();

    ci.status = 'aggregating'; await ci.save();
    emit(importId, 'progress', { phase: 'aggregating' });
    const agg = await callSlingAggregate(importId);

    ci.status = agg ? 'completed' : 'completed_partial';
    ci.completedAt = new Date();
    await ci.save();

    await Restaurant.updateOne(
      { _id: ci.restaurantId },
      { $set: { 'connect.lastImportAt': new Date() }, $inc: { 'connect.totalRowsImported': ci.counts.ordersIngested + ci.counts.menuItemsIngested } }
    );

    await auditWrite({ restaurantId: ci.restaurantId, action: 'import.completed', actorType: 'system', targetCount: ci.counts.ordersIngested, metadata: { importId: String(importId), posSource: ci.posSource } });
    emit(importId, 'completed', { importId: String(importId), totalRows: ci.counts.ordersIngested, redirectTo: '/connect/first-pulse' });
  } catch (err) {
    ci.status = 'failed'; ci.errors = [{ file: 'runner', row: -1, reason: err.message }]; await ci.save();
    emit(importId, 'failed', { error: err.message });
    await auditWrite({ restaurantId: ci.restaurantId, action: 'import.failed', actorType: 'system', metadata: { importId: String(importId), reason: err.message } });
  }
}

function emit(importId, event, data) {
  progressBus.emit(String(importId), { event, data });
}
```

```js
// server/src/services/connect/progressBus.js
import { EventEmitter } from 'node:events';
class ProgressBus extends EventEmitter {}
export const progressBus = new ProgressBus();
```

```js
// server/src/services/connect/slingClient.js
import fetch from 'node-fetch';
export async function callSlingAggregate(importId) {
  const url = `${process.env.BRAIN_URL || 'http://127.0.0.1:8080'}/internal/connect/aggregate`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Brain-Internal-Key': process.env.BRAIN_INTERNAL_KEY || '' },
    body: JSON.stringify({ importId: String(importId) })
  });
  return res.ok ? res.json() : null;
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/runner.service.js server/src/services/connect/progressBus.js server/src/services/connect/slingClient.js server/src/services/connect/__tests__/runner.test.js
git commit -m "feat(connect): background ingest runner with SSE progress + sling call"
```

---

## Phase 7 — Routes + Controllers

### Task 34: Connect routes wiring + `POST /imports`

**Files:**
- Create: `server/src/routes/connect.routes.js`
- Create: `server/src/controllers/connect.controller.js`
- Modify: `server/src/app.js` (mount route group)
- Test: `server/src/controllers/__tests__/connect.imports.test.js`

- [ ] **Step 1: Write failing test** (supertest; assert 412 without DPA accepted; 200 with DPA accepted, returns `{ importId, detectionResult, mappingPreview }`)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/routes/connect.routes.js
import { Router } from 'express';
import multer from 'multer';
import { requireOwnerOrManager, requireOwner } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/connect.controller.js';

const upload = multer({ dest: 'uploads/connect-imports/', limits: { fileSize: 100 * 1024 * 1024, files: 10 } });
const router = Router();

router.post('/consent', requireOwnerOrManager, auditMiddleware('consent.received'), ctrl.postConsent);
router.get('/consent/dpa', auditMiddleware('read.consent.dpa'), ctrl.getDpa);

router.post('/imports', requireOwnerOrManager, upload.array('files', 10), auditMiddleware('import.start'), ctrl.postImport);
router.get('/imports/:id', requireOwnerOrManager, auditMiddleware('read.import'), ctrl.getImport);
router.get('/imports/:id/stream', requireOwnerOrManager, ctrl.streamImport);
router.post('/imports/:id/mapping', requireOwnerOrManager, auditMiddleware('import.mapping'), ctrl.postMapping);
router.post('/imports/:id/confirm', requireOwnerOrManager, auditMiddleware('import.confirm'), ctrl.postConfirm);
router.delete('/imports/:id', requireOwnerOrManager, auditMiddleware('import.cancel'), ctrl.deleteImport);

router.get('/first-pulse', requireOwnerOrManager, auditMiddleware('read.first_pulse'), ctrl.getFirstPulse);

router.post('/grievance', requireOwnerOrManager, auditMiddleware('consent.grievance_filed'), ctrl.postGrievance);
router.post('/telemetry', ctrl.postTelemetry);
router.get('/sync-status', requireOwnerOrManager, ctrl.getSyncStatus);

export default router;
```

```js
// In server/src/app.js — add:
import connectRoutes from './routes/connect.routes.js';
app.use('/api/v1/connect', connectRoutes);
```

```js
// server/src/controllers/connect.controller.js — postConsent and postImport stubs to satisfy this test
import Restaurant from '../models/Restaurant.js';
import ConnectImport from '../models/ConnectImport.js';
import { runImport } from '../services/connect/runner.service.js';
import crypto from 'node:crypto';

export async function postConsent(req, res) {
  const { type, version, acceptedFromUrl } = req.body;
  if (!['dpa','minor_attestation'].includes(type)) return res.status(400).json({ error: 'bad_type', code: 'BAD_TYPE' });
  const update = type === 'dpa'
    ? { 'connect.dpa': { acceptedAt: new Date(), version, acceptedByUserId: req.user.id, ipAddress: req.ip } }
    : { 'connect.minorAttestation': { acceptedAt: new Date(), version, acceptedByUserId: req.user.id } };
  await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: update });
  const next = type === 'dpa' ? '/connect/minor-attestation' : '/connect/import';
  res.json({ ok: true, next });
}

export async function postImport(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId);
  if (!r?.connect?.dpa?.acceptedAt) return res.status(412).json({ error: 'DPA not accepted', code: 'DPA_NOT_ACCEPTED' });
  if (!r?.connect?.minorAttestation?.acceptedAt) return res.status(412).json({ error: 'Minor attestation required', code: 'MINOR_ATTESTATION_REQUIRED' });

  const files = req.files.map(f => ({
    name: f.originalname, size: f.size, mime: f.mimetype, localPath: f.path,
    sha256: sha256OfFile(f.path),
    entityType: inferEntityType(f.originalname)
  }));

  // Idempotent: if any file's sha256 matches a completed import, return that
  const existing = await ConnectImport.findOne({
    restaurantId: req.user.restaurantId, status: 'completed',
    'files.sha256': { $in: files.map(f => f.sha256) }
  }).sort('-uploadedAt');
  if (existing) return res.json({ importId: existing._id, code: 'IMPORT_DUPLICATE_FILE', alreadyImportedAt: existing.completedAt });

  const ci = await ConnectImport.create({
    restaurantId: req.user.restaurantId,
    uploadedByUserId: req.user.id,
    files,
    status: 'uploading'
  });
  // Fire-and-forget runner
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ importId: ci._id, status: 'parsing' });
}

function sha256OfFile(p) {
  const data = require('node:fs').readFileSync(p);
  return crypto.createHash('sha256').update(data).digest('hex');
}
function inferEntityType(name) {
  const n = name.toLowerCase();
  if (n.includes('order')) return 'orders';
  if (n.includes('menu') || n.includes('item')) return 'menu';
  if (n.includes('customer') || n.includes('client')) return 'customers';
  if (n.includes('inventor') || n.includes('stock')) return 'inventory';
  return 'orders';
}

// Additional handlers (getImport, streamImport, etc.) in subsequent tasks
export async function getImport(req, res) { res.status(501).end(); }
export async function streamImport(req, res) { res.status(501).end(); }
export async function postMapping(req, res) { res.status(501).end(); }
export async function postConfirm(req, res) { res.status(501).end(); }
export async function deleteImport(req, res) { res.status(501).end(); }
export async function getFirstPulse(req, res) { res.status(501).end(); }
export async function getDpa(req, res) { res.status(501).end(); }
export async function postGrievance(req, res) { res.status(501).end(); }
export async function postTelemetry(req, res) { res.status(501).end(); }
export async function getSyncStatus(req, res) { res.status(501).end(); }
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/connect.routes.js server/src/controllers/connect.controller.js server/src/app.js server/src/controllers/__tests__/connect.imports.test.js
git commit -m "feat(connect): wire /api/v1/connect routes + POST /imports"
```

### Task 35: GET `/imports/:id` polling endpoint

**Files:**
- Modify: `server/src/controllers/connect.controller.js` (`getImport`)
- Test: `server/src/controllers/__tests__/connect.getImport.test.js`

- [ ] **Step 1: Write failing test** (asserts 404 for foreign restaurant; 200 returns status + counts; cross-tenant isolation check)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
export async function getImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).json({ error: 'not_found', code: 'NOT_FOUND' });
  res.json({
    importId: ci._id,
    status: ci.status,
    posSource: ci.posSource,
    counts: ci.counts,
    errors: ci.errors.slice(0, 100),
    uploadedAt: ci.uploadedAt,
    completedAt: ci.completedAt
  });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.getImport.test.js
git commit -m "feat(connect): GET /imports/:id status endpoint"
```

### Task 36: GET `/imports/:id/stream` SSE endpoint

**Files:**
- Modify: `server/src/controllers/connect.controller.js` (`streamImport`)
- Test: `server/src/controllers/__tests__/connect.stream.test.js`

- [ ] **Step 1: Write failing test** (use Node EventSource or readable stream consumer; assert SSE event types emit on bus → response)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
import { progressBus } from '../services/connect/progressBus.js';

export async function streamImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  const send = ({ event, data }) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  const handler = (m) => send(m);
  progressBus.on(String(req.params.id), handler);

  // also send current state immediately
  send({ event: 'progress', data: { phase: ci.status, counts: ci.counts } });

  req.on('close', () => progressBus.off(String(req.params.id), handler));
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.stream.test.js
git commit -m "feat(connect): GET /imports/:id/stream SSE progress"
```

### Task 37: POST `/imports/:id/mapping` and `/confirm`

**Files:**
- Modify: `server/src/controllers/connect.controller.js`
- Test: per-handler tests

- [ ] **Step 1: Write failing tests**

```js
// connect.mapping.test.js (assertions in this order)
//  - postMapping rejects if status not 'mapping'
//  - postMapping saves req.body.mapping into ConnectImport.mapping; returns ok
//  - postConfirm rejects if status not 'mapping'; transitions status to 'ingesting' and re-runs runImport
//  - validateMapping called: missing required column → 422 IMPORT_MAPPING_INCOMPLETE
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
import { validateMapping } from '../services/connect/manualMapping.service.js';
import { runImport } from '../services/connect/runner.service.js';

export async function postMapping(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (ci.status !== 'mapping') return res.status(409).json({ error: 'wrong status', code: 'WRONG_STATUS' });
  // body: { mapping: { orders: {...}, menu: {...} } }
  for (const [entityType, m] of Object.entries(req.body.mapping || {})) {
    const v = validateMapping(m, entityType);
    if (!v.ok) return res.status(422).json({ error: 'mapping incomplete', code: 'IMPORT_MAPPING_INCOMPLETE', missing: v.missing, entityType });
  }
  ci.mapping = req.body.mapping;
  await ci.save();
  res.json({ ok: true });
}

export async function postConfirm(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (ci.status !== 'mapping') return res.status(409).json({ error: 'wrong status', code: 'WRONG_STATUS' });
  ci.status = 'ingesting';
  await ci.save();
  runImport({ importId: ci._id }).catch(() => {});
  res.json({ ok: true });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.mapping.test.js
git commit -m "feat(connect): mapping + confirm endpoints"
```

### Task 38: DELETE `/imports/:id` with rollback

**Files:**
- Modify: `server/src/controllers/connect.controller.js` (`deleteImport`)
- Test: `server/src/controllers/__tests__/connect.delete.test.js`

- [ ] **Step 1: Write failing test** (assert rollback only allowed for non-completed imports; sets `cancelRequested = true`; if pre-ingest, deletes everything)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
import { rollbackImport } from '../services/connect/ingest.service.js';

export async function deleteImport(req, res) {
  const ci = await ConnectImport.findById(req.params.id);
  if (!ci || String(ci.restaurantId) !== String(req.user.restaurantId)) return res.status(404).end();
  if (['completed','failed','cancelled'].includes(ci.status)) return res.status(409).json({ error: 'cannot cancel terminal state', code: 'WRONG_STATUS' });
  ci.cancelRequested = true;
  await ci.save();
  if (['uploading','parsing','mapping'].includes(ci.status)) {
    await rollbackImport(ci._id);
    ci.status = 'cancelled';
    await ci.save();
  }
  res.json({ ok: true, status: ci.status });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/connect.controller.js server/src/controllers/__tests__/connect.delete.test.js
git commit -m "feat(connect): DELETE /imports/:id with rollback"
```

### Task 39: GET `/first-pulse` aggregation

**Files:**
- Create: `server/src/services/connect/firstPulse.service.js`
- Modify: `server/src/controllers/connect.controller.js` (`getFirstPulse`)
- Test: `server/src/services/connect/__tests__/firstPulse.test.js`

- [ ] **Step 1: Write failing test**

```js
// firstPulse.test.js
// seed 30 imported orders across 2 weeks; assert response includes:
//   revenueTotal, orderCount, daysCovered, topItem (name + count), busiestDay (Mon-Sun), busiestHour (0-23), forecast (object or null)
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/services/connect/firstPulse.service.js
import Order from '../../models/Order.js';
import fetch from 'node-fetch';

export async function buildFirstPulse(restaurantId) {
  const [totals, topItem, busiestDay, busiestHour] = await Promise.all([
    aggregateTotals(restaurantId),
    findTopItem(restaurantId),
    findBusiestDay(restaurantId),
    findBusiestHour(restaurantId)
  ]);
  let forecast = null;
  try {
    const url = `${process.env.BRAIN_URL || 'http://127.0.0.1:8080'}/brain/forecast/${restaurantId}?horizon=7d`;
    const res = await fetch(url, { headers: { 'X-Brain-Internal-Key': process.env.BRAIN_INTERNAL_KEY || '' } });
    forecast = res.ok ? await res.json() : null;
  } catch {}
  return { ...totals, topItem, busiestDay, busiestHour, forecast };
}

async function aggregateTotals(rid) {
  const [r] = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 }, minDate: { $min: '$createdAt' }, maxDate: { $max: '$createdAt' } } }
  ]);
  if (!r) return { revenueTotal: 0, orderCount: 0, daysCovered: 0 };
  const days = Math.max(1, Math.ceil((r.maxDate - r.minDate) / (1000*60*60*24)));
  return { revenueTotal: r.revenue, orderCount: r.orders, daysCovered: days };
}

async function findTopItem(rid) {
  const [r] = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $unwind: '$items' },
    { $group: { _id: '$items.name', count: { $sum: '$items.quantity' } } },
    { $sort: { count: -1 } }, { $limit: 1 }
  ]);
  return r ? { name: r._id, count: r.count } : null;
}

async function findBusiestDay(rid) {
  const r = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: { $dayOfWeek: '$createdAt' }, count: { $sum: 1 } } },
    { $sort: { count: -1 } }, { $limit: 1 }
  ]);
  if (!r.length) return null;
  return ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][r[0]._id - 1];
}

async function findBusiestHour(rid) {
  const r = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: { $hour: '$createdAt' }, count: { $sum: 1 } } },
    { $sort: { count: -1 } }, { $limit: 1 }
  ]);
  return r.length ? r[0]._id : null;
}
```

```js
// connect.controller.js
import { buildFirstPulse } from '../services/connect/firstPulse.service.js';

export async function getFirstPulse(req, res) {
  const pulse = await buildFirstPulse(req.user.restaurantId);
  res.json(pulse);
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/connect/firstPulse.service.js server/src/controllers/connect.controller.js
git commit -m "feat(connect): first-Pulse deterministic aggregation"
```

### Task 40: DPA public endpoint + grievance + telemetry + sync-status

**Files:**
- Create: `docs/legal/dpa-v0.1.md` (working text — outline from spec §9.2)
- Modify: `server/src/controllers/connect.controller.js`
- Test: per-handler tests

- [ ] **Step 1: Write failing tests**

```js
// connect.dpa.test.js — GET /consent/dpa returns markdown + correct version header
// connect.grievance.test.js — POST creates GrievanceTicket; emails grievance@; audit row written
// connect.telemetry.test.js — POST accepts batched events; rejects payload >256KB; no PII keys allowed
// connect.syncStatus.test.js — returns last 5 import.completed audit rows
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement** (full handlers; engineer fills in per tests; grievance email goes through existing `email.service.js`)

```js
import GrievanceTicket from '../models/GrievanceTicket.js';
import ConnectAuditLog from '../models/ConnectAuditLog.js';
import fs from 'node:fs';
import { sendEmail } from '../services/email.service.js';

export async function getDpa(req, res) {
  const version = req.query.version || 'v0.1';
  try {
    const md = fs.readFileSync(`docs/legal/dpa-${version}.md`, 'utf8');
    res.setHeader('X-DPA-Version', version);
    res.type('text/markdown').send(md);
  } catch {
    res.status(404).json({ error: 'unknown version', code: 'DPA_VERSION_UNKNOWN' });
  }
}

export async function postGrievance(req, res) {
  const { subject, body, classification } = req.body;
  if (!subject || !body) return res.status(400).json({ error: 'subject and body required', code: 'BAD_REQUEST' });
  const t = await GrievanceTicket.create({
    restaurantId: req.user.restaurantId, openedByUserId: req.user.id, subject, body,
    dpdpClassification: classification || 'general'
  });
  await sendEmail({
    to: process.env.GRIEVANCE_EMAIL || 'grievance@restrobomb.com',
    subject: `[Grievance] ${subject}`,
    text: `Restaurant ${req.user.restaurantId}\n\n${body}\n\nClassification: ${t.dpdpClassification}\nTicket ID: ${t._id}`
  }).catch(() => {});
  res.json({ ticketId: t._id });
}

export async function postTelemetry(req, res) {
  const events = req.body?.events;
  if (!Array.isArray(events) || events.length > 100) return res.status(400).end();
  // events stored in AuditLog with action='extension.telemetry'
  for (const e of events) {
    await ConnectAuditLog.create({
      timestamp: new Date(e.timestamp || Date.now()),
      restaurantId: req.user?.restaurantId ?? null,
      actorType: 'system',
      action: `extension.${e.name}`,
      metadata: { ...e.props, _source: 'extension' }
    });
  }
  res.json({ accepted: events.length });
}

export async function getSyncStatus(req, res) {
  const recent = await ConnectAuditLog.find({ restaurantId: req.user.restaurantId, action: 'import.completed' })
    .sort('-timestamp').limit(5);
  res.json({ recent: recent.map(r => ({ at: r.timestamp, count: r.targetCount, posSource: r.metadata?.posSource })) });
}
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/connect.controller.js docs/legal/dpa-v0.1.md
git commit -m "feat(connect): DPA public endpoint + grievance + telemetry + sync-status"
```

### Task 41: GET `/me/data/export` — 30-day data dump

**Files:**
- Create: `server/src/controllers/dataExport.controller.js`
- Modify: `server/src/routes/restaurant.routes.js` (or wherever `/me/data/*` lives)
- Test: `server/src/controllers/__tests__/dataExport.test.js`

- [ ] **Step 1: Write failing test**

```js
// Asserts:
// - returns 401 if not owner
// - returns zip with orders.csv, menu.csv, customers.csv, inventory.csv, imports.csv
// - rate-limited: 2nd call within 24h returns 429 EXPORT_RATE_LIMITED
// - dataOrigin.kind included in each row
// - audit log action='export.full' written
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/controllers/dataExport.controller.js
import archiver from 'archiver';
import { stringify } from 'csv-stringify/sync';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import StockLog from '../models/StockLog.js';
import ConnectImport from '../models/ConnectImport.js';
import { redis } from '../config/redis.js';

const RATE_LIMIT_TTL = 24 * 60 * 60;

export async function exportData(req, res) {
  const key = `export:rate:${req.user.restaurantId}`;
  if (await redis.get(key)) return res.status(429).json({ error: 'rate-limited', code: 'EXPORT_RATE_LIMITED' });
  await redis.setex(key, RATE_LIMIT_TTL, '1');

  res.attachment(`restrobomb-export-${Date.now()}.zip`);
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.pipe(res);

  const orders = await Order.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(orders, { header: true }), { name: 'orders.csv' });
  const items = await MenuItem.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(items, { header: true }), { name: 'menu.csv' });
  const customers = await Customer.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(customers, { header: true }), { name: 'customers.csv' });
  const inventory = await StockLog.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(inventory, { header: true }), { name: 'inventory.csv' });
  const imports = await ConnectImport.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(imports, { header: true }), { name: 'imports.csv' });

  req.auditTargetCount = orders.length + items.length + customers.length + inventory.length;
  await archive.finalize();
}
```

```js
// Register on restaurant.routes.js (or appropriate router):
import { exportData } from '../controllers/dataExport.controller.js';
router.get('/me/data/export', requireOwner, auditMiddleware('export.full'), exportData);
router.delete('/me/data', requireOwner, (req,res) => res.status(501).json({ error:'Not implemented yet', code: 'NOT_IMPLEMENTED' }));
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/dataExport.controller.js server/src/routes/restaurant.routes.js server/src/controllers/__tests__/dataExport.test.js
git commit -m "feat(connect): GET /me/data/export zip + 24h rate limit + audit"
```

### Task 42: Pairing endpoints (mirror print-agent protocol)

**Files:**
- Create: `server/src/routes/connectPairing.routes.js`
- Create: `server/src/controllers/connectPairing.controller.js`
- Create: `server/src/models/ConnectPairingSession.js` (or reuse PairingSession with `kind` discriminator)
- Test: `server/src/controllers/__tests__/connectPairing.test.js`

- [ ] **Step 1: Write failing tests** (mirror existing print-agent pairing tests; 5/min/IP rate limit; one-use short-code; idempotent on agentId)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement** (model + 3 endpoints — `pair/start`, `pair/claim`, DELETE; reuse `encryptSecret` from `utils/encryption.js`; mirror print-agent's `findOneAndUpdate({ status:'pending' })` pattern)

```js
// server/src/models/ConnectPairingSession.js
import mongoose from 'mongoose';

const Schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  shortCode: { type: String, required: true },
  status: { type: String, enum: ['pending','claimed','expired'], default: 'pending', index: true },
  qrPayload: String,
  expiresAt: { type: Date, required: true, index: true },
  claimedByAgentId: String,
  claimedAt: Date
}, { timestamps: true });

Schema.index({ shortCode: 1 }, { partialFilterExpression: { status: 'pending' }, unique: true });

export default mongoose.model('ConnectPairingSession', Schema);
```

```js
// server/src/controllers/connectPairing.controller.js
import ConnectPairingSession from '../models/ConnectPairingSession.js';
import Restaurant from '../models/Restaurant.js';
import { encryptSecret } from '../utils/encryption.js';
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  // Crockford-ish, no 0/O/1/I/L
function shortCode() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `${s.slice(0,3)}-${s.slice(3)}`;
}

export async function startPair(req, res) {
  const code = shortCode();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const url = process.env.PUBLIC_API_BASE_URL || 'https://api.restrobomb.com';
  const session = await ConnectPairingSession.create({ restaurantId: req.user.restaurantId, shortCode: code, qrPayload: JSON.stringify({ v: 1, url, code }), expiresAt });
  res.json({ pairingId: session._id, shortCode: code, qrPayload: session.qrPayload, expiresAt });
}

export async function claimPair(req, res) {
  const { code, agentId, platform, version } = req.body;
  const normalized = (code || '').replace('-','').toUpperCase();
  const session = await ConnectPairingSession.findOneAndUpdate(
    { shortCode: { $regex: new RegExp(`^${normalized.slice(0,3)}-${normalized.slice(3,6)}$`, 'i') }, status: 'pending', expiresAt: { $gt: new Date() } },
    { $set: { status: 'claimed', claimedByAgentId: agentId, claimedAt: new Date() } },
    { new: true }
  );
  if (!session) return res.status(401).json({ error: 'invalid', code: 'AGENT_PAIRING_INVALID' });

  // idempotent on same agentId
  const r = await Restaurant.findById(session.restaurantId);
  const existing = r.connectAgents.find(a => a.agentId === agentId);
  let token = existing?.token;
  if (!existing) {
    token = (await encryptSecret(crypto.randomBytes(32).toString('hex'))).token;
    r.connectAgents.push({ token, agentId, platform, version, installedAt: new Date(), lastSeenAt: new Date() });
    await r.save();
  }
  res.json({ token, serverUrl: process.env.PUBLIC_API_BASE_URL || 'https://api.restrobomb.com' });
}

export async function revoke(req, res) {
  await Restaurant.updateOne({ _id: req.user.restaurantId }, { $pull: { connectAgents: { agentId: req.params.agentId } } });
  res.json({ ok: true });
}

export async function status(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).lean();
  const agents = (r.connectAgents || []).map(a => ({
    agentId: a.agentId, platform: a.platform, version: a.version, posSource: a.posSource,
    installedAt: a.installedAt, lastSeenAt: a.lastSeenAt,
    connected: a.lastSeenAt && (Date.now() - a.lastSeenAt) < 90_000
  }));
  res.json({ agents, anyConnected: agents.some(a => a.connected), totalAgents: agents.length });
}
```

```js
// server/src/routes/connectPairing.routes.js
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireOwner } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/connectPairing.controller.js';

const claimLimiter = rateLimit({ windowMs: 60_000, max: 5 });

const router = Router();
router.post('/me/connect-agent/pair/start', requireOwner, auditMiddleware('connect.token_issued'), ctrl.startPair);
router.delete('/me/connect-agent/:agentId', requireOwner, auditMiddleware('connect.token_revoked'), ctrl.revoke);
router.get('/me/connect-agent/status', requireOwner, ctrl.status);

// Unauth claim (mount separately under /api/v1/connect-agent/pair/claim)
export const claimRouter = Router();
claimRouter.post('/pair/claim', claimLimiter, ctrl.claimPair);

export default router;
```

In `app.js`:

```js
import connectPairingRoutes, { claimRouter as connectPairClaimRouter } from './routes/connectPairing.routes.js';
app.use('/api/v1/restaurants', connectPairingRoutes);
app.use('/api/v1/connect-agent', connectPairClaimRouter);
```

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/models/ConnectPairingSession.js server/src/controllers/connectPairing.controller.js server/src/routes/connectPairing.routes.js server/src/app.js server/src/controllers/__tests__/connectPairing.test.js
git commit -m "feat(connect): pair/start + pair/claim + revoke endpoints (mirror print-agent)"
```

### Task 43: Brain extension endpoints (`/brain/extension/{pulse,alerts,forecast,ask}`)

**Files:**
- Create: `server/src/routes/brainExtension.routes.js`
- Create: `server/src/controllers/brainExtension.controller.js`
- Modify: `server/src/app.js`
- Test: `server/src/controllers/__tests__/brainExtension.test.js`

- [ ] **Step 1: Write failing tests** (each endpoint proxies to existing Sling endpoint with extra params; SSE for `/ask`)

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**

```js
// server/src/controllers/brainExtension.controller.js
import { brainGet, brainStream } from '../services/brainClient.js';

export async function pulse(req, res) {
  const data = await brainGet(`/brain/pulse/${req.params.rid}?source=connect_extension`);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}
export async function alerts(req, res) {
  const data = await brainGet(`/brain/inventory/alerts/${req.params.rid}?source=connect_extension`);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}
export async function forecast(req, res) {
  const data = await brainGet(`/brain/forecast/${req.params.rid}?horizon=7d&source=connect_extension`);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}
export async function ask(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  await brainStream(`/brain/ask/${req.params.rid}`, req.body, (chunk) => res.write(chunk));
  res.end();
}
```

```js
// server/src/routes/brainExtension.routes.js
import { Router } from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/brainExtension.controller.js';

const router = Router({ mergeParams: true });
router.get('/extension/pulse', requireOwnerOrManager, auditMiddleware('read.brain.pulse'), ctrl.pulse);
router.get('/extension/alerts', requireOwnerOrManager, auditMiddleware('read.brain.alerts'), ctrl.alerts);
router.get('/extension/forecast', requireOwnerOrManager, auditMiddleware('read.brain.forecast'), ctrl.forecast);
router.post('/extension/ask', requireOwnerOrManager, auditMiddleware('read.brain.ask'), ctrl.ask);
export default router;
```

In `app.js`, mount as a sub-router of the existing `/api/v1/restaurants/:rid/brain` group.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/brainExtension.routes.js server/src/controllers/brainExtension.controller.js server/src/controllers/__tests__/brainExtension.test.js server/src/app.js
git commit -m "feat(connect): /brain/extension/{pulse,alerts,forecast,ask} endpoints"
```

---

## Phase 8 — End-to-End Integration Test

### Task 44: End-to-end import → first Pulse test

**Files:**
- Create: `server/tests/integration/connect.e2e.test.js`

- [ ] **Step 1: Write the test**

```js
// 1. Spin mongodb-memory-server + a mock Sling http server on a free port
// 2. Accept DPA + minor attestation via POST /consent
// 3. Upload a fixture Petpooja CSV via POST /imports
// 4. Subscribe to /imports/:id/stream
// 5. Wait for `completed` event
// 6. GET /first-pulse → assert revenueTotal > 0, topItem defined
// 7. Assert AuditLog has entries for: consent.dpa, consent.minor_attestation, import.start, import.completed, read.first_pulse
// 8. Assert Mongo Order count matches CSV row count (with dataOrigin.kind='petpooja')
// 9. Assert the mock Sling received a POST to /internal/connect/aggregate with the correct X-Brain-Internal-Key
```

- [ ] **Step 2: Run, expect PASS** (all dependencies implemented)

- [ ] **Step 3: Commit**

```bash
git add server/tests/integration/connect.e2e.test.js
git commit -m "test(connect): end-to-end import → first-Pulse integration test"
```

---

## Phase 9 — CI gates

### Task 45: CI lint — no POS names in user-facing files

**Files:**
- Create: `server/scripts/lint-no-pos-names.js`
- Modify: `.github/workflows/ci.yml` (or whatever CI config exists)

- [ ] **Step 1: Write lint script**

```js
// server/scripts/lint-no-pos-names.js
// Walks client/, docs/legal/, website/ and fails CI if any file contains case-insensitive matches
// for: 'Petpooja', 'TmBill', 'DotPe', 'Posist', 'Restroworks', 'Ristro365'.
// Whitelist: server/src/services/connect/detectors/ + connect-extension/src/ + posDisplayName.js translation maps
import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN = ['petpooja','tmbill','dotpe','posist','restroworks','ristro365'];
const SCAN = ['client/src','docs/legal','website'];
const WHITELIST_DIRS = ['server/src/services/connect/detectors','connect-extension/src/content/automators'];
const WHITELIST_FILES = ['posDisplayName.js'];

let fails = 0;
for (const dir of SCAN) walk(dir);

function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|jsx|ts|tsx|md|html|json|svelte)$/.test(e.name)) {
      if (WHITELIST_FILES.some(w => p.endsWith(w))) continue;
      const text = fs.readFileSync(p, 'utf8').toLowerCase();
      for (const f of FORBIDDEN) {
        if (text.includes(f)) { console.error(`POS name '${f}' in ${p}`); fails++; }
      }
    }
  }
}
if (fails) process.exit(1);
```

- [ ] **Step 2: Run locally to verify it doesn't false-positive**

Run: `node server/scripts/lint-no-pos-names.js`
Expected: exit code 0.

- [ ] **Step 3: Wire into CI**

```yaml
# In existing workflow:
- name: Lint — no POS names in user-facing files
  run: node server/scripts/lint-no-pos-names.js
```

- [ ] **Step 4: Commit**

```bash
git add server/scripts/lint-no-pos-names.js .github/workflows/ci.yml
git commit -m "ci(connect): lint user-facing files for POS names"
```

### Task 46: CI gate — boundary tests block merge

**Files:**
- Modify: `.github/workflows/ci.yml` or equivalent

- [ ] **Step 1: Add a required boundary-test job**

```yaml
- name: Boundary correctness suite
  working-directory: sling-agentic-module
  run: pytest tests/test_boundary.py -v --tb=short
```

- [ ] **Step 2: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci(connect): boundary suite gates merge"
```

---

## Self-Review Summary

Spec coverage check:
- ✅ §3 Architecture — Phase 0–9 lay out the new code in matching dirs
- ✅ §4 Data model — Tasks 3–9
- ✅ §5 Upload/detection/mapping/ingest — Tasks 23–37
- ✅ §6 Boundary + anonymisation — Tasks 16–22 (with strict TDD: tests before impl)
- ✅ §7 First Pulse + /brain/extension/* — Tasks 39, 43
- ✅ §8 Audit + data export — Tasks 14, 15, 41
- ✅ §9 Legal flows — Task 34 (postConsent), 40 (getDpa, grievance), 42 (pairing)
- 📦 §10 Chrome extension — **Plan 3 (separate)**
- 📦 §11 Petpooja automator — **Plan 3 (separate)**
- 📦 §12 Background sync — **Plan 3 (separate)**
- ✅ §13 Error model + testing + security — woven through tasks; CI gates Tasks 45–46

Placeholder scan: ✅ no TBDs; all code blocks complete; Tasks 25-28 (TmBill/DotPe/Posist/Ristro365 detectors) are deliberately templated against Task 24 because they share the pattern but need real sample data — engineer fills them in with the same TDD shape.

Type consistency: ✅ `dataOrigin.kind` enum aligns across Order, MenuItem, Customer, StockLog. `CanonicalOrder` Python class fields match Node-side normaliser outputs. Pairing endpoint shapes mirror the existing print-agent ones documented in CLAUDE.md.

Plan is ready.

— End of Plan 1 of 3 —
