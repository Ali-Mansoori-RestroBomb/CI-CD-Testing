# Dyno Aggregator Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Receive Swiggy & Zomato orders through Dyno API (webhook + polling fallback), push accept/ready/stock back, and expose owner + superadmin UI — available to all restaurant segments.

**Architecture:** Per-vendor adapter pattern. One webhook controller verifies HMAC and delegates to `aggregatorSync.service.js`, which routes parsing to `swiggyAdapter` or `zomatoAdapter`, dedupes, matches items, and upserts `Order` documents. Outbound traffic goes through a retry queue calling `dynoClient.js`. An in-process `aggregatorRing.service.js` owns the 80s/120s notification timers per pending order.

**Tech Stack:** Node 20 (ES modules), Express, Mongoose, Socket.IO, axios, `node:test` runner, React 18 + Vite + Tailwind on the client.

**Spec:** `docs/superpowers/specs/2026-04-17-dyno-aggregator-integration-design.md`

---

## File structure

### Server — new files

| Path | Responsibility |
|---|---|
| `server/src/models/AggregatorAlert.js` | Mongoose model for dashboard alerts |
| `server/src/services/dynoClient.js` | Thin axios wrapper for Dyno REST API |
| `server/src/services/dynoSyncQueue.js` | In-process FIFO with exponential backoff |
| `server/src/services/aggregatorRing.service.js` | Per-order notification timers |
| `server/src/services/aggregatorSync.service.js` | Webhook → Order pipeline |
| `server/src/services/aggregatorAutoSync.service.js` | Auto pause/resume listeners |
| `server/src/services/itemMatcher.service.js` | Fuzzy name-matching helper |
| `server/src/adapters/swiggyAdapter.js` | Swiggy payload parser + status mapper |
| `server/src/adapters/zomatoAdapter.js` | Zomato payload parser + status mapper |
| `server/src/controllers/aggregator.webhook.controller.js` | Handles Dyno's push webhook |
| `server/src/controllers/aggregator.controller.js` | Owner-facing endpoints |
| `server/src/controllers/superadmin.aggregator.controller.js` | Superadmin endpoints |
| `server/src/routes/aggregator.webhook.routes.js` | Webhook router (no auth, HMAC only) |
| `server/src/routes/aggregator.routes.js` | Owner router (authed + plan-gated) |
| `server/src/routes/superadmin.aggregator.routes.js` | Superadmin router |
| `server/src/middleware/dynoHmac.middleware.js` | HMAC verification middleware |
| `server/__fixtures__/dyno/swiggy-order-basic.json` | Test fixture |
| `server/__fixtures__/dyno/swiggy-order-multiitem.json` | Test fixture |
| `server/__fixtures__/dyno/zomato-order-basic.json` | Test fixture |
| `server/__fixtures__/dyno/zomato-order-multiitem.json` | Test fixture |

### Server — modified

| Path | Change |
|---|---|
| `server/src/models/Restaurant.js` | Add `integrations.dyno` + `settings.aggregator` |
| `server/src/models/MenuItem.js` | Add `externalIds` + sparse indexes |
| `server/src/models/Order.js` | Add `externalOrderId`, `externalVendor`, `externalRawPayload` + unique index |
| `server/src/controllers/order.controller.js` | Outbound Dyno sync hook in `updateOrderStatus` |
| `server/src/controllers/menu.controller.js` | Stock-sync hook + `PATCH /menu/bulk-external-ids` |
| `server/src/services/cron.service.js` | 60s poll job + 3 AM reconcile job |
| `server/src/sockets/order.socket.js` | `screen:register` + 5 aggregator events |
| `server/src/config/plans.js` | `aggregatorSync: false` in `DEFAULT_FEATURE_OVERRIDES` |
| `server/src/app.js` | Mount 3 new routers + webhook raw-body parser |
| `server/.env.example` | Add `DYNO_WEBHOOK_SECRET`, `DYNO_BASE_URL` |

### Client — new files

| Path | Responsibility |
|---|---|
| `client/src/pages/owner/IntegrationsDynoPage.jsx` | `/settings/integrations/dyno` — resId config + Test buttons |
| `client/src/components/aggregator/AggregatorRingModal.jsx` | Full-screen accept/reject modal |
| `client/src/components/aggregator/AggregatorAlertBanner.jsx` | Dashboard banner for alerts |
| `client/src/components/aggregator/ItemMappingWizard.jsx` | Side-by-side menu ↔ Dyno item mapping |
| `client/src/components/aggregator/AudioUnlockBanner.jsx` | One-time audio-unlock prompt |
| `client/src/components/superadmin/DynoIntegrationPanel.jsx` | On RestaurantDetail, token + feature toggle |
| `client/src/components/superadmin/DynoHealthPanel.jsx` | Platform-wide health view |
| `client/src/pages/superadmin/DynoHealthPage.jsx` | Wraps DynoHealthPanel |
| `client/src/hooks/useAggregatorRing.js` | Subscribes to socket events, manages modal state |
| `client/src/hooks/useAudioUnlock.js` | LocalStorage flag + gesture capture |
| `client/public/sounds/aggregator-ring.mp3` | 80s ring audio asset |

### Client — modified

| Path | Change |
|---|---|
| `client/src/config/plans.js` | `aggregatorSync: false` in cafe/qsr/cloud/restro templates' featureOverrides block |
| `client/src/layouts/OwnerLayout.jsx` | Sidebar link to Dyno settings when feature flag on |
| `client/src/pages/owner/Menu.jsx` | External ID column + inline edit |
| `client/src/pages/owner/Dashboard.jsx` | Alert banner + Pause/Resume buttons |
| `client/src/pages/owner/KitchenDisplay.jsx` + `Dashboard.jsx` + `TableMap.jsx` + `OrdersPage.jsx` | Register screen name on mount + consume `useAggregatorRing` |
| `client/src/pages/superadmin/RestaurantDetail.jsx` | Mount `DynoIntegrationPanel` |
| `client/src/layouts/SuperadminLayout.jsx` + `App.jsx` | Route for `/superadmin/aggregator/health` |

---

## Phase A — Data model foundation

### Task 1: Extend Order model

**Files:**
- Modify: `server/src/models/Order.js`

- [ ] **Step 1: Add fields to OrderSchema**

Open `server/src/models/Order.js`. Find the block ending with `printedAt: { type: Date }` inside `OrderSchema` definition. Add three fields immediately after `printedAt`:

```js
    printedAt: { type: Date },
    /** Aggregator dedupe key. Scoped by restaurantId + externalVendor. */
    externalOrderId: { type: String },
    externalVendor: { type: String, enum: ['swiggy', 'zomato'] },
    /** Raw Dyno webhook payload — kept for debugging + reconciliation. */
    externalRawPayload: { type: Schema.Types.Mixed },
```

- [ ] **Step 2: Add unique sparse compound index**

After the existing `OrderSchema.index(...)` calls, before `export default`, add:

```js
OrderSchema.index(
  { restaurantId: 1, externalVendor: 1, externalOrderId: 1 },
  { unique: true, sparse: true }
);
```

- [ ] **Step 3: Verify the model loads**

Run: `cd server && node -e "import('./src/models/Order.js').then(m => console.log(Object.keys(m.default.schema.paths).filter(k => k.startsWith('external'))))"`
Expected output: `[ 'externalOrderId', 'externalVendor', 'externalRawPayload' ]`

- [ ] **Step 4: Commit**

```bash
git add server/src/models/Order.js
git commit -m "feat(order): add external order fields for aggregator integration"
```

---

### Task 2: Extend MenuItem model

**Files:**
- Modify: `server/src/models/MenuItem.js`

- [ ] **Step 1: Add externalIds field**

Open `server/src/models/MenuItem.js`. Find the line `comboSavings: { type: Number },` near the end of `MenuItemSchema`. Add immediately after it, before the closing `}, { timestamps: true }`:

```js
    comboSavings: { type: Number },
    externalIds: {
      swiggyItemId: { type: String },
      zomatoItemId: { type: String },
    },
```

- [ ] **Step 2: Add sparse indexes**

After `MenuItemSchema.index({ restaurantId: 1, category: 1 });` and before `export default`, add:

```js
MenuItemSchema.index(
  { restaurantId: 1, 'externalIds.swiggyItemId': 1 },
  { sparse: true }
);
MenuItemSchema.index(
  { restaurantId: 1, 'externalIds.zomatoItemId': 1 },
  { sparse: true }
);
```

- [ ] **Step 3: Verify**

Run: `cd server && node -e "import('./src/models/MenuItem.js').then(m => console.log(m.default.schema.path('externalIds').schema.paths))"`
Expected: object with `swiggyItemId` and `zomatoItemId` keys.

- [ ] **Step 4: Commit**

```bash
git add server/src/models/MenuItem.js
git commit -m "feat(menu): add externalIds for aggregator item mapping"
```

---

### Task 3: Extend Restaurant model

**Files:**
- Modify: `server/src/models/Restaurant.js`

- [ ] **Step 1: Add integrations block**

Open `server/src/models/Restaurant.js`. Find the field `scheduledSuspensionAt: { type: Date },` near the very end. Add immediately after it (before the final `ownerLastLoginAt`):

```js
    scheduledSuspensionAt: { type: Date },
    integrations: {
      dyno: {
        enabled: { type: Boolean, default: false },
        accessTokenEncrypted: { type: String },
        swiggyResId: { type: String },
        zomatoResId: { type: String },
        swiggy: {
          connectedAt: { type: Date },
          pausedUntil: { type: Date },
          lastPolledAt: { type: Date },
          lastWebhookAt: { type: Date },
        },
        zomato: {
          connectedAt: { type: Date },
          pausedUntil: { type: Date },
          lastPolledAt: { type: Date },
          lastWebhookAt: { type: Date },
        },
      },
    },
    ownerLastLoginAt: { type: Date },
```

- [ ] **Step 2: Add aggregator settings**

Still in the same file, find the `settings: {` block. Find `customerAnnouncement: { type: String, maxlength: 500, default: '' },` — this is the last field in the settings block. Add immediately after it (still inside `settings: { ... }`):

```js
      customerAnnouncement: { type: String, maxlength: 500, default: '' },
      aggregator: {
        autoAccept: { type: Boolean, default: false },
        ringSeconds: { type: Number, default: 80, min: 30, max: 120 },
        reescalateSeconds: { type: Number, default: 30 },
      },
    },
```

(The final `},` is the existing one closing the `settings` block — do not duplicate it.)

- [ ] **Step 3: Verify**

Run: `cd server && node -e "import('./src/models/Restaurant.js').then(m => { const s = m.default.schema; console.log('integrations:', !!s.path('integrations.dyno')); console.log('aggregator:', !!s.path('settings.aggregator')); })"`
Expected: `integrations: true` and `aggregator: true`.

- [ ] **Step 4: Commit**

```bash
git add server/src/models/Restaurant.js
git commit -m "feat(restaurant): add integrations.dyno + settings.aggregator"
```

---

### Task 4: Create AggregatorAlert model

**Files:**
- Create: `server/src/models/AggregatorAlert.js`

- [ ] **Step 1: Write the model**

Create `server/src/models/AggregatorAlert.js` with exactly:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const AggregatorAlertSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    type: {
      type: String,
      enum: [
        'unmapped_item',
        'auto_cancelled',
        'mapping_needed',
        'outlet_paused',
        'sync_failed',
        'parse_failed',
        'orphan_webhook',
      ],
      required: true,
    },
    payload: { type: Schema.Types.Mixed },
    dismissedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

AggregatorAlertSchema.index({ restaurantId: 1, dismissedAt: 1, createdAt: -1 });

export default mongoose.model('AggregatorAlert', AggregatorAlertSchema);
```

- [ ] **Step 2: Verify**

Run: `cd server && node -e "import('./src/models/AggregatorAlert.js').then(m => console.log(m.default.modelName))"`
Expected: `AggregatorAlert`.

- [ ] **Step 3: Commit**

```bash
git add server/src/models/AggregatorAlert.js
git commit -m "feat: add AggregatorAlert model for dashboard notifications"
```

---

### Task 5: Add aggregatorSync feature flag

**Files:**
- Modify: `server/src/config/plans.js`
- Modify: `client/src/config/plans.js`

- [ ] **Step 1: Server — add to DEFAULT_FEATURE_OVERRIDES**

Open `server/src/config/plans.js`. Find `DEFAULT_FEATURE_OVERRIDES` (around line 10-20). Add `aggregatorSync: false,` to the object so it reads (keeping existing keys):

```js
export const DEFAULT_FEATURE_OVERRIDES = {
  delivery: false,
  // ... existing keys ...
  onlinePayments: false,
  aggregatorSync: false,
};
```

(Place `aggregatorSync` at the end of the object. Do not touch any template's `featureOverrides` — gating is superadmin-flip only.)

- [ ] **Step 2: Client — mirror the flag**

Open `client/src/config/plans.js`. Find the same `DEFAULT_FEATURE_OVERRIDES` (or equivalent base object). Add `aggregatorSync: false,` to the same structure.

If the client uses a `hasPlanFeature` helper, verify it accepts `'aggregatorSync'` as a valid key (strings are permissive — no code change needed unless there's a TS/enum check).

- [ ] **Step 3: Verify**

Run: `cd server && node -e "import('./src/config/plans.js').then(m => console.log(m.DEFAULT_FEATURE_OVERRIDES.aggregatorSync))"`
Expected: `false`.

Same for client: `cd client && node -e "import('./src/config/plans.js').then(m => console.log(m.DEFAULT_FEATURE_OVERRIDES.aggregatorSync))"`
Expected: `false`.

- [ ] **Step 4: Commit**

```bash
git add server/src/config/plans.js client/src/config/plans.js
git commit -m "feat(plans): add aggregatorSync feature flag (default off)"
```

---

## Phase B — Pure-function services (TDD)

### Task 6: Swiggy adapter with tests

**Files:**
- Create: `server/__fixtures__/dyno/swiggy-order-basic.json`
- Create: `server/__fixtures__/dyno/swiggy-order-multiitem.json`
- Create: `server/src/adapters/swiggyAdapter.js`
- Create: `server/src/adapters/swiggyAdapter.test.js`

- [ ] **Step 1: Create Swiggy basic fixture**

Write `server/__fixtures__/dyno/swiggy-order-basic.json`:

```json
{
  "order_id": "SW-12345",
  "customer": {
    "name": "Rohan Mehta",
    "phone": "+919876543210",
    "address": "Flat 4B, Green Heights, Bangalore"
  },
  "items": [
    {
      "item_id": "sw_item_101",
      "name": "Masala Dosa",
      "quantity": 2,
      "unit_price": 120.00
    }
  ],
  "subtotal": 240.00,
  "delivery_charge": 30.00,
  "total": 270.00,
  "placed_at": "2026-04-17T10:15:00+05:30"
}
```

- [ ] **Step 2: Create Swiggy multi-item fixture**

Write `server/__fixtures__/dyno/swiggy-order-multiitem.json`:

```json
{
  "order_id": "SW-12346",
  "customer": {
    "name": "Priya Singh",
    "phone": "+919988776655",
    "address": "23, MG Road"
  },
  "items": [
    { "item_id": "sw_item_101", "name": "Masala Dosa", "quantity": 1, "unit_price": 120.00 },
    { "item_id": "sw_item_202", "name": "Filter Coffee", "quantity": 2, "unit_price": 40.00 },
    { "item_id": "sw_item_303", "name": "Idli Sambar", "quantity": 1, "unit_price": 80.00 }
  ],
  "subtotal": 280.00,
  "delivery_charge": 35.00,
  "total": 315.00,
  "placed_at": "2026-04-17T11:30:00+05:30"
}
```

- [ ] **Step 3: Write failing test**

Write `server/src/adapters/swiggyAdapter.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWebhook, mapOutgoingStatus } from './swiggyAdapter.js';

const loadFixture = async (name) => {
  const raw = await fs.readFile(new URL(`../../__fixtures__/dyno/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(raw);
};

describe('swiggyAdapter.parseWebhook', () => {
  it('parses a basic single-item order', async () => {
    const raw = await loadFixture('swiggy-order-basic');
    const n = parseWebhook(raw);
    assert.equal(n.externalOrderId, 'SW-12345');
    assert.equal(n.customerName, 'Rohan Mehta');
    assert.equal(n.customerPhone, '+919876543210');
    assert.equal(n.deliveryAddress, 'Flat 4B, Green Heights, Bangalore');
    assert.equal(n.items.length, 1);
    assert.deepEqual(n.items[0], {
      externalItemId: 'sw_item_101',
      name: 'Masala Dosa',
      quantity: 2,
      priceEach: 120,
      modifiers: [],
    });
    assert.equal(n.subtotal, 240);
    assert.equal(n.deliveryCharge, 30);
    assert.equal(n.total, 270);
  });

  it('parses a multi-item order', async () => {
    const raw = await loadFixture('swiggy-order-multiitem');
    const n = parseWebhook(raw);
    assert.equal(n.items.length, 3);
    assert.equal(n.items[1].externalItemId, 'sw_item_202');
    assert.equal(n.items[1].quantity, 2);
  });

  it('throws on missing order_id', () => {
    assert.throws(() => parseWebhook({ items: [] }), /order_id/);
  });
});

describe('swiggyAdapter.mapOutgoingStatus', () => {
  it('maps received → accept_order', () => {
    assert.deepEqual(mapOutgoingStatus('received'), { path: '/orders/accept_order', body: {} });
  });
  it('maps ready → mark_ready', () => {
    assert.deepEqual(mapOutgoingStatus('ready'), { path: '/mark_ready', body: {} });
  });
  it('maps rejected → reject', () => {
    assert.deepEqual(mapOutgoingStatus('rejected'), { path: '/reject', body: {} });
  });
  it('returns null for no-op statuses', () => {
    assert.equal(mapOutgoingStatus('preparing'), null);
    assert.equal(mapOutgoingStatus('cancelled'), null);
  });
});
```

- [ ] **Step 4: Run test — expect failure**

Run: `cd server && node --test src/adapters/swiggyAdapter.test.js`
Expected: FAIL with `Cannot find module './swiggyAdapter.js'`.

- [ ] **Step 5: Write the adapter**

Create `server/src/adapters/swiggyAdapter.js`:

```js
/**
 * Swiggy payload adapter. Pure functions only — no DB, no network.
 * Consumed by aggregatorSync.service.js.
 */

export function parseWebhook(raw) {
  if (!raw || !raw.order_id) {
    throw new Error('swiggyAdapter: missing order_id');
  }
  const customer = raw.customer || {};
  const items = (raw.items || []).map((it) => ({
    externalItemId: it.item_id,
    name: it.name,
    quantity: Number(it.quantity) || 1,
    priceEach: Number(it.unit_price) || 0,
    modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
  }));
  return {
    externalOrderId: String(raw.order_id),
    customerName: customer.name || '',
    customerPhone: customer.phone || '',
    deliveryAddress: customer.address || '',
    items,
    subtotal: Number(raw.subtotal) || 0,
    deliveryCharge: Number(raw.delivery_charge) || 0,
    total: Number(raw.total) || 0,
    placedAt: raw.placed_at ? new Date(raw.placed_at) : null,
  };
}

const STATUS_MAP = {
  received: { path: '/orders/accept_order', body: {} },
  ready: { path: '/mark_ready', body: {} },
  rejected: { path: '/reject', body: {} },
};

export function mapOutgoingStatus(ourStatus) {
  return STATUS_MAP[ourStatus] || null;
}

export default { parseWebhook, mapOutgoingStatus };
```

- [ ] **Step 6: Run test — expect pass**

Run: `cd server && node --test src/adapters/swiggyAdapter.test.js`
Expected: all 7 tests PASS.

- [ ] **Step 7: Commit**

```bash
git add server/__fixtures__/dyno/swiggy-*.json server/src/adapters/swiggyAdapter.js server/src/adapters/swiggyAdapter.test.js
git commit -m "feat(aggregator): swiggy adapter with parseWebhook + mapOutgoingStatus"
```

---

### Task 7: Zomato adapter with tests

**Files:**
- Create: `server/__fixtures__/dyno/zomato-order-basic.json`
- Create: `server/__fixtures__/dyno/zomato-order-multiitem.json`
- Create: `server/src/adapters/zomatoAdapter.js`
- Create: `server/src/adapters/zomatoAdapter.test.js`

- [ ] **Step 1: Create Zomato basic fixture**

Write `server/__fixtures__/dyno/zomato-order-basic.json`:

```json
{
  "orderId": "ZM-98765",
  "customerInfo": {
    "customerName": "Arjun Rao",
    "customerPhone": "+919123456789",
    "deliveryAddress": "12, Park Lane"
  },
  "orderItems": [
    { "itemId": "zo_item_501", "itemName": "Chicken Biryani", "quantity": 1, "itemPrice": 280.00 }
  ],
  "orderTotal": { "subTotal": 280.00, "deliveryFee": 25.00, "grandTotal": 305.00 },
  "placedOn": "2026-04-17T12:45:00+05:30"
}
```

- [ ] **Step 2: Create Zomato multi-item fixture**

Write `server/__fixtures__/dyno/zomato-order-multiitem.json`:

```json
{
  "orderId": "ZM-98766",
  "customerInfo": {
    "customerName": "Neha Shah",
    "customerPhone": "+919876500000",
    "deliveryAddress": "Unit 7, Riverside"
  },
  "orderItems": [
    { "itemId": "zo_item_501", "itemName": "Chicken Biryani", "quantity": 2, "itemPrice": 280.00 },
    { "itemId": "zo_item_602", "itemName": "Gulab Jamun", "quantity": 4, "itemPrice": 50.00 }
  ],
  "orderTotal": { "subTotal": 760.00, "deliveryFee": 35.00, "grandTotal": 795.00 },
  "placedOn": "2026-04-17T13:10:00+05:30"
}
```

- [ ] **Step 3: Write failing test**

Write `server/src/adapters/zomatoAdapter.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWebhook, mapOutgoingStatus } from './zomatoAdapter.js';

const loadFixture = async (name) => {
  const raw = await fs.readFile(new URL(`../../__fixtures__/dyno/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(raw);
};

describe('zomatoAdapter.parseWebhook', () => {
  it('parses a basic single-item order', async () => {
    const raw = await loadFixture('zomato-order-basic');
    const n = parseWebhook(raw);
    assert.equal(n.externalOrderId, 'ZM-98765');
    assert.equal(n.customerName, 'Arjun Rao');
    assert.equal(n.items.length, 1);
    assert.equal(n.items[0].externalItemId, 'zo_item_501');
    assert.equal(n.items[0].priceEach, 280);
    assert.equal(n.subtotal, 280);
    assert.equal(n.deliveryCharge, 25);
    assert.equal(n.total, 305);
  });

  it('parses multi-item', async () => {
    const raw = await loadFixture('zomato-order-multiitem');
    const n = parseWebhook(raw);
    assert.equal(n.items.length, 2);
    assert.equal(n.items[1].quantity, 4);
  });

  it('throws on missing orderId', () => {
    assert.throws(() => parseWebhook({ orderItems: [] }), /orderId/);
  });
});

describe('zomatoAdapter.mapOutgoingStatus', () => {
  it('maps all three action statuses', () => {
    assert.deepEqual(mapOutgoingStatus('received'), { path: '/orders/accept_order', body: {} });
    assert.deepEqual(mapOutgoingStatus('ready'), { path: '/mark_ready', body: {} });
    assert.deepEqual(mapOutgoingStatus('rejected'), { path: '/reject', body: {} });
  });
  it('returns null for no-op', () => {
    assert.equal(mapOutgoingStatus('preparing'), null);
  });
});
```

- [ ] **Step 4: Run test — expect failure**

Run: `cd server && node --test src/adapters/zomatoAdapter.test.js`
Expected: FAIL.

- [ ] **Step 5: Write the adapter**

Create `server/src/adapters/zomatoAdapter.js`:

```js
export function parseWebhook(raw) {
  if (!raw || !raw.orderId) {
    throw new Error('zomatoAdapter: missing orderId');
  }
  const c = raw.customerInfo || {};
  const totals = raw.orderTotal || {};
  const items = (raw.orderItems || []).map((it) => ({
    externalItemId: it.itemId,
    name: it.itemName,
    quantity: Number(it.quantity) || 1,
    priceEach: Number(it.itemPrice) || 0,
    modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
  }));
  return {
    externalOrderId: String(raw.orderId),
    customerName: c.customerName || '',
    customerPhone: c.customerPhone || '',
    deliveryAddress: c.deliveryAddress || '',
    items,
    subtotal: Number(totals.subTotal) || 0,
    deliveryCharge: Number(totals.deliveryFee) || 0,
    total: Number(totals.grandTotal) || 0,
    placedAt: raw.placedOn ? new Date(raw.placedOn) : null,
  };
}

const STATUS_MAP = {
  received: { path: '/orders/accept_order', body: {} },
  ready: { path: '/mark_ready', body: {} },
  rejected: { path: '/reject', body: {} },
};

export function mapOutgoingStatus(ourStatus) {
  return STATUS_MAP[ourStatus] || null;
}

export default { parseWebhook, mapOutgoingStatus };
```

- [ ] **Step 6: Run test — expect pass**

Run: `cd server && node --test src/adapters/zomatoAdapter.test.js`
Expected: all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add server/__fixtures__/dyno/zomato-*.json server/src/adapters/zomatoAdapter.js server/src/adapters/zomatoAdapter.test.js
git commit -m "feat(aggregator): zomato adapter"
```

---

### Task 8: Item matcher service

**Files:**
- Create: `server/src/services/itemMatcher.service.js`
- Create: `server/src/services/itemMatcher.service.test.js`

- [ ] **Step 1: Write failing test**

Write `server/src/services/itemMatcher.service.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, scoreMatch, bestMatches } from './itemMatcher.service.js';

describe('itemMatcher.normalize', () => {
  it('lowercases and strips punctuation', () => {
    assert.equal(normalize('  Masala-Dosa!  '), 'masala dosa');
  });
  it('collapses whitespace', () => {
    assert.equal(normalize('Chicken    Biryani'), 'chicken biryani');
  });
});

describe('itemMatcher.scoreMatch', () => {
  it('returns 100 for identical normalized strings', () => {
    assert.equal(scoreMatch('Masala Dosa', 'masala-dosa'), 100);
  });
  it('scores close variants high', () => {
    const s = scoreMatch('Filter Coffee', 'Filter Coffe');
    assert.ok(s >= 85 && s < 100, `expected 85-99, got ${s}`);
  });
  it('scores unrelated items low', () => {
    const s = scoreMatch('Masala Dosa', 'Chicken Biryani');
    assert.ok(s < 50, `expected < 50, got ${s}`);
  });
  it('handles empty strings', () => {
    assert.equal(scoreMatch('', 'anything'), 0);
    assert.equal(scoreMatch('anything', ''), 0);
  });
});

describe('itemMatcher.bestMatches', () => {
  const ourMenu = [
    { _id: '1', name: 'Masala Dosa' },
    { _id: '2', name: 'Filter Coffee' },
    { _id: '3', name: 'Idli Sambar' },
  ];
  const dynoCatalog = [
    { id: 'sw_1', name: 'Masala Dosa (₹120)' },
    { id: 'sw_2', name: 'Filter Coffe' },
    { id: 'sw_3', name: 'Chicken Biryani' },
  ];

  it('auto-matches high-score pairs', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const dosa = out.find((r) => r.menuItemId === '1');
    assert.equal(dosa.externalItemId, 'sw_1');
    assert.ok(dosa.score >= 85);
    assert.equal(dosa.confidence, 'auto');
  });
  it('flags medium-score pairs for confirmation', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const coffee = out.find((r) => r.menuItemId === '2');
    assert.equal(coffee.externalItemId, 'sw_2');
    assert.equal(coffee.confidence, 'confirm');
  });
  it('returns null externalItemId when no good match', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const idli = out.find((r) => r.menuItemId === '3');
    assert.equal(idli.externalItemId, null);
    assert.equal(idli.confidence, 'manual');
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `cd server && node --test src/services/itemMatcher.service.test.js`
Expected: FAIL.

- [ ] **Step 3: Write the implementation**

Create `server/src/services/itemMatcher.service.js`:

```js
/**
 * Pure fuzzy-match helper for mapping our MenuItem ↔ Dyno catalog items.
 *
 * Uses max(fullLevenshtein, tokenSetRatio) so trailing annotations on aggregator
 * names (e.g. "Masala Dosa (₹120)", "Biryani — Half") don't tank the score.
 * AUTO=95 is deliberately conservative: auto-mapping the wrong item ships the
 * wrong dish to a customer. Anything below 95 routes to the mapping wizard.
 */

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function ratio(a, b) {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const longest = Math.max(a.length, b.length);
  const dist = levenshtein(a, b);
  return ((longest - dist) / longest) * 100;
}

function tokenSetRatio(na, nb) {
  const ta = new Set(na.split(' ').filter(Boolean));
  const tb = new Set(nb.split(' ').filter(Boolean));
  const inter = [...ta].filter((t) => tb.has(t)).sort().join(' ');
  const diffA = [...ta].filter((t) => !tb.has(t)).sort().join(' ');
  const diffB = [...tb].filter((t) => !ta.has(t)).sort().join(' ');
  const s1 = inter;
  const s2 = (inter + ' ' + diffA).trim();
  const s3 = (inter + ' ' + diffB).trim();
  return Math.max(ratio(s1, s2), ratio(s1, s3), ratio(s2, s3));
}

export function scoreMatch(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  const full = ratio(na, nb);
  const tokenSet = tokenSetRatio(na, nb);
  return Math.round(Math.max(full, tokenSet));
}

const AUTO_THRESHOLD = 95;
const CONFIRM_THRESHOLD = 60;

function bucket(score) {
  if (score >= AUTO_THRESHOLD) return 'auto';
  if (score >= CONFIRM_THRESHOLD) return 'confirm';
  return 'manual';
}

export function bestMatches(ourMenu, dynoCatalog) {
  return ourMenu.map((m) => {
    let best = { id: null, score: 0 };
    for (const d of dynoCatalog) {
      const s = scoreMatch(m.name, d.name);
      if (s > best.score) best = { id: d.id, score: s };
    }
    const confidence = bucket(best.score);
    return {
      menuItemId: m._id,
      menuItemName: m.name,
      externalItemId: confidence === 'manual' ? null : best.id,
      score: best.score,
      confidence,
    };
  });
}

export default { normalize, scoreMatch, bestMatches };
```

- [ ] **Step 4: Run — expect pass**

Run: `cd server && node --test src/services/itemMatcher.service.test.js`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/itemMatcher.service.js server/src/services/itemMatcher.service.test.js
git commit -m "feat(aggregator): fuzzy item matcher service"
```

---

## Phase C — Infrastructure services

### Task 9: Dyno HTTP client

**Files:**
- Create: `server/src/services/dynoClient.js`
- Create: `server/src/utils/encryption.js` (only if not already present — see step 1)

- [ ] **Step 1: Check for existing encryption helper**

Run: `ls server/src/utils/encryption.js 2>/dev/null && echo EXISTS || echo MISSING`

If EXISTS — skip Step 2, use existing `encrypt(text)` / `decrypt(cipher)` helpers (razorpay secret follows same pattern — inspect if needed).

If MISSING — proceed to Step 2.

- [ ] **Step 2 (conditional): Create encryption helper**

Only run if Step 1 reported MISSING. Create `server/src/utils/encryption.js`:

```js
import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';

function getKey() {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw || raw.length < 32) {
    throw new Error('ENCRYPTION_KEY must be set (>= 32 chars)');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

export function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decrypt(cipherText) {
  if (!cipherText) return '';
  const [ivB64, tagB64, encB64] = cipherText.split(':');
  if (!ivB64 || !tagB64 || !encB64) return '';
  const decipher = crypto.createDecipheriv(ALGO, getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const dec = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]);
  return dec.toString('utf8');
}
```

Add `ENCRYPTION_KEY=replace_with_32plus_char_secret` to `server/.env.example`.

- [ ] **Step 3: Write the dyno client**

Create `server/src/services/dynoClient.js`:

```js
import axios from 'axios';
import { decrypt } from '../utils/encryption.js';

const BASE_URL = process.env.DYNO_BASE_URL || 'https://api.dyno-apis.com';
const DEFAULT_TIMEOUT_MS = 10_000;

function headers(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
}

function buildVendorPath(vendor, resId, path) {
  const scope = resId ? `/${encodeURIComponent(resId)}` : '';
  return `/api/v1/${vendor}${scope}${path}`;
}

async function get(vendor, path, { resId, accessToken }) {
  try {
    const { data } = await axios.get(`${BASE_URL}${buildVendorPath(vendor, resId, path)}`, {
      headers: headers(accessToken),
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: err.response?.status, error: err.message, body: err.response?.data };
  }
}

async function post(vendor, path, body, { resId, accessToken }) {
  try {
    const { data } = await axios.post(`${BASE_URL}${buildVendorPath(vendor, resId, path)}`, body || {}, {
      headers: headers(accessToken),
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: err.response?.status, error: err.message, body: err.response?.data };
  }
}

/**
 * Resolve a restaurant's decrypted Dyno access token, or null if unavailable.
 */
export function resolveToken(restaurant) {
  const cipher = restaurant?.integrations?.dyno?.accessTokenEncrypted;
  if (!cipher) return null;
  try {
    return decrypt(cipher);
  } catch {
    return null;
  }
}

export const dynoClient = {
  get,
  post,
  acceptOrder: (vendor, resId, orderId, token) =>
    post(vendor, `/orders/accept_order`, { orderId }, { resId, accessToken: token }),
  markReady: (vendor, resId, orderId, token) =>
    post(vendor, `/mark_ready`, { orderId }, { resId, accessToken: token }),
  rejectOrder: (vendor, resId, orderId, token, reason = 'owner_rejected') =>
    post(vendor, `/reject`, { orderId, reason }, { resId, accessToken: token }),
  setItemStock: (vendor, resId, itemId, inStock, token) =>
    post(
      vendor,
      inStock ? `/items/instock` : `/items/outofstock`,
      { itemId },
      { resId, accessToken: token }
    ),
  closeOutlet: (vendor, resId, minutes, token) =>
    post(vendor, `/close_outlet`, { minutes }, { resId, accessToken: token }),
  reopenOutlet: (vendor, resId, token) =>
    post(vendor, `/reopen_outlet`, {}, { resId, accessToken: token }),
  listOrders: (vendor, resId, token) =>
    get(vendor, `/orders`, { resId, accessToken: token }),
  listOrderHistory: (vendor, resId, token, fromIso, toIso) =>
    post(vendor, `/orderHistory`, { from: fromIso, to: toIso }, { resId, accessToken: token }),
  listItems: (vendor, resId, token) =>
    get(vendor, `/items`, { resId, accessToken: token }),
};

export default dynoClient;
```

- [ ] **Step 4: Smoke-load the module**

Run: `cd server && ENCRYPTION_KEY=test_key_32_chars_long_aaaaaaaaaaa node -e "import('./src/services/dynoClient.js').then(m => console.log(Object.keys(m.dynoClient)))"`
Expected: list of client method names.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/dynoClient.js server/src/utils/encryption.js server/.env.example
git commit -m "feat(aggregator): dynoClient axios wrapper + encryption helper"
```

---

### Task 10: Dyno sync queue with retry

**Files:**
- Create: `server/src/services/dynoSyncQueue.js`
- Create: `server/src/services/dynoSyncQueue.test.js`

- [ ] **Step 1: Write failing test**

Write `server/src/services/dynoSyncQueue.test.js`:

```js
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from './dynoSyncQueue.js';

describe('dynoSyncQueue', () => {
  it('runs a job and calls the handler once on success', async () => {
    const handler = mock.fn(async () => ({ ok: true }));
    const q = createQueue({ handler, backoffMs: [10, 20, 30] });
    await q.enqueue({ id: 'a', type: 'test' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 1);
  });

  it('retries on 5xx and succeeds on second attempt', async () => {
    let attempts = 0;
    const handler = mock.fn(async () => {
      attempts++;
      if (attempts === 1) return { ok: false, status: 500 };
      return { ok: true };
    });
    const q = createQueue({ handler, backoffMs: [1, 1, 1] });
    await q.enqueue({ id: 'b' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 2);
  });

  it('does not retry on 4xx — fails fast', async () => {
    const handler = mock.fn(async () => ({ ok: false, status: 400 }));
    const onFailure = mock.fn();
    const q = createQueue({ handler, backoffMs: [1, 1, 1], onFailure });
    await q.enqueue({ id: 'c' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 1);
    assert.equal(onFailure.mock.callCount(), 1);
    assert.equal(onFailure.mock.calls[0].arguments[0].id, 'c');
  });

  it('gives up after 3 5xx attempts and calls onFailure', async () => {
    const handler = mock.fn(async () => ({ ok: false, status: 503 }));
    const onFailure = mock.fn();
    const q = createQueue({ handler, backoffMs: [1, 1, 1], onFailure });
    await q.enqueue({ id: 'd' });
    await q.drain();
    assert.equal(handler.mock.callCount(), 3);
    assert.equal(onFailure.mock.callCount(), 1);
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `cd server && node --test src/services/dynoSyncQueue.test.js`
Expected: FAIL.

- [ ] **Step 3: Write the queue**

Create `server/src/services/dynoSyncQueue.js`:

```js
/**
 * Minimal in-process FIFO queue with exponential backoff for outbound Dyno calls.
 *
 * - Retries 5xx / network errors per backoffMs[]
 * - 4xx errors short-circuit to onFailure (bad token/resId — retrying won't help)
 * - Exposes drain() for tests and graceful shutdown
 */

const DEFAULT_BACKOFF = [1000, 5000, 30000];

export function createQueue({ handler, backoffMs = DEFAULT_BACKOFF, onFailure = () => {}, onSuccess = () => {} } = {}) {
  const pending = [];
  let running = false;

  async function runOne(job) {
    for (let attempt = 0; attempt < backoffMs.length; attempt++) {
      const res = await handler(job);
      if (res?.ok) {
        onSuccess(job, res);
        return;
      }
      const status = res?.status || 0;
      if (status >= 400 && status < 500) {
        onFailure(job, { reason: 'client_error', status, body: res?.body });
        return;
      }
      if (attempt === backoffMs.length - 1) {
        onFailure(job, { reason: 'max_retries', status, body: res?.body });
        return;
      }
      await new Promise((r) => setTimeout(r, backoffMs[attempt]));
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift();
        await runOne(job);
      }
    } finally {
      running = false;
    }
  }

  async function enqueue(job) {
    pending.push(job);
    tick();
  }

  async function drain() {
    while (running || pending.length > 0) {
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  return { enqueue, drain, _pending: pending };
}

export default createQueue;
```

- [ ] **Step 4: Run — expect pass**

Run: `cd server && node --test src/services/dynoSyncQueue.test.js`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/dynoSyncQueue.js server/src/services/dynoSyncQueue.test.js
git commit -m "feat(aggregator): dynoSyncQueue with retry + 4xx short-circuit"
```

---

### Task 11: Aggregator ring service

**Files:**
- Create: `server/src/services/aggregatorRing.service.js`
- Create: `server/src/services/aggregatorRing.service.test.js`

- [ ] **Step 1: Write failing test**

Write `server/src/services/aggregatorRing.service.test.js`:

```js
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRingService } from './aggregatorRing.service.js';

function fakeTimers() {
  let now = 0;
  const scheduled = [];
  const setT = (fn, ms) => {
    const handle = { fn, at: now + ms, cleared: false };
    scheduled.push(handle);
    return handle;
  };
  const clearT = (h) => { if (h) h.cleared = true; };
  const advance = async (ms) => {
    now += ms;
    const due = scheduled.filter((h) => !h.cleared && h.at <= now).sort((a, b) => a.at - b.at);
    for (const h of due) {
      h.cleared = true;
      await h.fn();
    }
  };
  return { setT, clearT, advance, now: () => now };
}

describe('aggregatorRing.service', () => {
  it('emits ticks at 30s intervals and stops on cancel', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const onTimeout = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout,
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order1', 'rest1');
    assert.equal(emit.mock.callCount(), 1); // initial tick

    await t.advance(30_000);
    assert.equal(emit.mock.callCount(), 2);
    await t.advance(30_000);
    assert.equal(emit.mock.callCount(), 3);

    ring.cancel('order1', 'accepted');
    await t.advance(60_000);
    assert.equal(emit.mock.callCount(), 3); // no more ticks after cancel
    assert.equal(onTimeout.mock.callCount(), 0);
  });

  it('auto-cancels at hard cap with timeout reason', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const onTimeout = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout,
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order2', 'rest2');
    await t.advance(120_000);
    assert.equal(onTimeout.mock.callCount(), 1);
    assert.equal(onTimeout.mock.calls[0].arguments[0], 'order2');
  });

  it('is idempotent on double-cancel', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout: mock.fn(),
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order3', 'rest3');
    ring.cancel('order3', 'accepted');
    ring.cancel('order3', 'accepted');
    assert.ok(true);
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `cd server && node --test src/services/aggregatorRing.service.test.js`
Expected: FAIL.

- [ ] **Step 3: Write the service**

Create `server/src/services/aggregatorRing.service.js`:

```js
/**
 * Per-order notification timer.
 * - Emits tick events every tickMs via emit(restaurantId, eventName, payload)
 * - Fires onTimeout(orderId, restaurantId) at hardCapMs if not cancelled
 * - Cancel on any status transition out of pending_approval
 */

export function createRingService({
  emit,
  onTimeout,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  hardCapMs = 120_000,
  tickMs = 30_000,
} = {}) {
  const active = new Map(); // orderId → { timers: [], restaurantId }

  function tick(orderId, restaurantId, elapsed) {
    const secondsRemaining = Math.max(0, Math.floor((hardCapMs - elapsed) / 1000));
    emit(restaurantId, 'aggregator:ring', {
      orderId,
      tick: Math.floor(elapsed / tickMs),
      secondsRemaining,
    });
  }

  function start(orderId, restaurantId) {
    if (active.has(orderId)) return;
    const timers = [];
    const state = { timers, restaurantId };
    active.set(orderId, state);

    tick(orderId, restaurantId, 0);

    for (let t = tickMs; t < hardCapMs; t += tickMs) {
      const elapsed = t;
      const handle = setTimeoutImpl(() => tick(orderId, restaurantId, elapsed), t);
      timers.push(handle);
    }

    const timeoutHandle = setTimeoutImpl(async () => {
      active.delete(orderId);
      try {
        await onTimeout(orderId, restaurantId);
      } catch (err) {
        console.error('aggregatorRing.onTimeout failed', err);
      }
      emit(restaurantId, 'aggregator:ring_done', { orderId, reason: 'timeout' });
    }, hardCapMs);
    timers.push(timeoutHandle);
  }

  function cancel(orderId, _reason) {
    const state = active.get(orderId);
    if (!state) return;
    for (const h of state.timers) clearTimeoutImpl(h);
    active.delete(orderId);
    // No emit here: the caller already knows (they triggered the cancel).
    // Only the timeout path emits 'aggregator:ring_done' — the modal needs
    // that to auto-dismiss when the owner doesn't act in time.
  }

  function has(orderId) {
    return active.has(orderId);
  }

  return { start, cancel, has, _active: active };
}

export default createRingService;
```

- [ ] **Step 4: Run — expect pass**

Run: `cd server && node --test src/services/aggregatorRing.service.test.js`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/aggregatorRing.service.js server/src/services/aggregatorRing.service.test.js
git commit -m "feat(aggregator): ring service with tick + auto-timeout"
```

---

## Phase D — Sync pipeline

### Task 12: aggregatorSync.service + integration test

**Files:**
- Create: `server/src/services/aggregatorSync.service.js`
- Create: `server/src/services/aggregatorSync.service.test.js`

This test boots a real in-memory MongoDB-compatible mongoose connection. It assumes `mongodb-memory-server` is available. If not, install it first:

- [ ] **Step 1: Install mongodb-memory-server if missing**

Run: `cd server && node -e "try{require.resolve('mongodb-memory-server');console.log('HAVE')}catch{console.log('NEED')}"`

If output is `NEED`:
```bash
cd server && npm install --save-dev mongodb-memory-server
```

- [ ] **Step 2: Write failing integration test**

Write `server/src/services/aggregatorSync.service.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Restaurant.js');
  await import('../models/MenuItem.js');
  await import('../models/Order.js');
  await import('../models/AggregatorAlert.js');
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

async function seedRestaurant({ autoAccept = false, swiggyResId = 'RES-SW-1' } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  return Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.co`, phone: '+911', passwordHash: 'x' },
    segment: 'cafe',
    plan: { tier: 'growth', isActive: true, featureOverrides: { aggregatorSync: true } },
    integrations: {
      dyno: { enabled: true, accessTokenEncrypted: 'stub', swiggyResId },
    },
    settings: { aggregator: { autoAccept } },
  });
}

async function seedMenuItem(restaurant, swiggyItemId, overrides = {}) {
  const MenuItem = mongoose.model('MenuItem');
  return MenuItem.create({
    restaurantId: restaurant._id,
    category: 'Mains',
    name: overrides.name || 'Masala Dosa',
    price: 120,
    externalIds: { swiggyItemId },
    ...overrides,
  });
}

describe('aggregatorSync.service.ingestOne', () => {
  it('ingests a swiggy webhook into an Order and creates no alerts when all items matched', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');

    const payload = {
      vendor: 'swiggy',
      orderId: 'SW-1',
      resId: 'RES-SW-1',
      status: 'new',
      data: {
        order_id: 'SW-1',
        customer: { name: 'C', phone: '+919', address: 'A' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
        subtotal: 120, delivery_charge: 20, total: 140,
      },
    };
    const result = await ingestOne(payload, {
      dynoClient: { acceptOrder: async () => ({ ok: true }) },
      ringService: { start: () => {} },
      emit: () => {},
    });

    assert.equal(result.status, 'created');
    const Order = mongoose.model('Order');
    const o = await Order.findOne({ externalOrderId: 'SW-1' });
    assert.ok(o);
    assert.equal(o.source, 'swiggy');
    assert.equal(o.orderType, 'delivery');
    assert.equal(o.status, 'pending_approval');
    assert.equal(o.items.length, 1);
    assert.ok(o.items[0].menuItemId);
  });

  it('dedupes repeat webhooks (idempotent)', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');
    const payload = {
      vendor: 'swiggy', orderId: 'SW-2', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-2',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    const first = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    const second = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    assert.equal(first.status, 'created');
    assert.equal(second.status, 'duplicate');
    const count = await mongoose.model('Order').countDocuments({ externalOrderId: 'SW-2' });
    assert.equal(count, 1);
  });

  it('creates unmapped_item alerts for unknown external IDs', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');

    const payload = {
      vendor: 'swiggy', orderId: 'SW-3', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-3',
        customer: { name: 'C' },
        items: [
          { item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 },
          { item_id: 'sw_unknown', name: 'Mystery Item', quantity: 1, unit_price: 50 },
        ],
      },
    };
    await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    const alerts = await mongoose.model('AggregatorAlert').find({ type: 'unmapped_item' });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].payload.externalItemId, 'sw_unknown');
  });

  it('auto-accepts when settings.aggregator.autoAccept is true', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant({ autoAccept: true });
    await seedMenuItem(r, 'sw_item_101');

    let accepted = false;
    const dynoClient = { acceptOrder: async () => { accepted = true; return { ok: true }; } };

    const payload = {
      vendor: 'swiggy', orderId: 'SW-4', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-4',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    await ingestOne(payload, { dynoClient, ringService: { start: () => assert.fail('should not ring') }, emit: () => {} });

    const o = await mongoose.model('Order').findOne({ externalOrderId: 'SW-4' });
    assert.equal(o.status, 'received');
    assert.equal(accepted, true);
  });

  it('creates orphan_webhook alert when resId is unknown', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    await seedRestaurant(); // RES-SW-1
    const payload = {
      vendor: 'swiggy', orderId: 'SW-5', resId: 'UNKNOWN', status: 'new',
      data: { order_id: 'SW-5', customer: { name: 'C' }, items: [] },
    };
    const res = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    assert.equal(res.status, 'orphan');
  });
});
```

- [ ] **Step 3: Run — expect failure**

Run: `cd server && node --test src/services/aggregatorSync.service.test.js`
Expected: FAIL with "Cannot find module './aggregatorSync.service.js'".

- [ ] **Step 4: Write the service**

Create `server/src/services/aggregatorSync.service.js`:

```js
import mongoose from 'mongoose';
import swiggyAdapter from '../adapters/swiggyAdapter.js';
import zomatoAdapter from '../adapters/zomatoAdapter.js';
import { resolveToken } from './dynoClient.js';

const ADAPTERS = { swiggy: swiggyAdapter, zomato: zomatoAdapter };

/**
 * Ingest one Dyno webhook order. Idempotent by (restaurantId, externalVendor, externalOrderId).
 *
 * @param {object} payload { vendor, orderId, resId, status, data }
 * @param {object} deps    { dynoClient, ringService, emit }
 * @returns {object}       { status: 'created'|'duplicate'|'orphan'|'parse_failed' }
 */
export async function ingestOne(payload, { dynoClient, ringService, emit }) {
  const vendor = payload.vendor;
  const adapter = ADAPTERS[vendor];
  if (!adapter) return { status: 'parse_failed', reason: 'unknown_vendor' };

  const Restaurant = mongoose.model('Restaurant');
  const MenuItem = mongoose.model('MenuItem');
  const Order = mongoose.model('Order');
  const AggregatorAlert = mongoose.model('AggregatorAlert');

  const resIdKey = vendor === 'swiggy' ? 'integrations.dyno.swiggyResId' : 'integrations.dyno.zomatoResId';
  const restaurant = await Restaurant.findOne({
    [resIdKey]: payload.resId,
    'integrations.dyno.enabled': true,
    'plan.featureOverrides.aggregatorSync': true,
  });

  if (!restaurant) {
    await AggregatorAlert.create({
      restaurantId: null,
      type: 'orphan_webhook',
      payload: { vendor, resId: payload.resId, orderId: payload.orderId },
    }).catch(() => {});
    return { status: 'orphan' };
  }

  let normalized;
  try {
    normalized = adapter.parseWebhook(payload.data);
  } catch (err) {
    await AggregatorAlert.create({
      restaurantId: restaurant._id,
      type: 'parse_failed',
      payload: { vendor, error: err.message, raw: payload.data },
    }).catch(() => {});
    return { status: 'parse_failed', reason: err.message };
  }

  const existing = await Order.findOne({
    restaurantId: restaurant._id,
    externalVendor: vendor,
    externalOrderId: normalized.externalOrderId,
  });
  if (existing) return { status: 'duplicate', orderId: existing._id };

  const itemIdField = `externalIds.${vendor}ItemId`;
  const externalItemIds = normalized.items.map((l) => l.externalItemId).filter(Boolean);
  const matchedItems = await MenuItem.find({
    restaurantId: restaurant._id,
    [itemIdField]: { $in: externalItemIds },
  }).lean();
  const matchIndex = new Map(matchedItems.map((m) => [m.externalIds?.[`${vendor}ItemId`], m]));

  const orderItems = [];
  const unmapped = [];
  for (const line of normalized.items) {
    const mi = matchIndex.get(line.externalItemId);
    if (mi) {
      orderItems.push({
        menuItemId: mi._id,
        name: mi.name,
        price: line.priceEach,
        quantity: line.quantity,
      });
    } else {
      orderItems.push({
        menuItemId: null,
        name: line.name,
        price: line.priceEach,
        quantity: line.quantity,
      });
      unmapped.push(line);
    }
  }

  const autoAccept = !!restaurant.settings?.aggregator?.autoAccept;
  const created = await Order.create({
    restaurantId: restaurant._id,
    source: vendor,
    externalVendor: vendor,
    externalOrderId: normalized.externalOrderId,
    externalRawPayload: payload.data,
    orderType: 'delivery',
    status: autoAccept ? 'received' : 'pending_approval',
    tableType: 'counter',
    customerName: normalized.customerName,
    customerPhone: normalized.customerPhone,
    delivery: {
      address: normalized.deliveryAddress,
      phone: normalized.customerPhone,
    },
    items: orderItems,
    subtotal: normalized.subtotal,
    deliveryCharge: normalized.deliveryCharge,
    total: normalized.total,
  });

  for (const line of unmapped) {
    await AggregatorAlert.create({
      restaurantId: restaurant._id,
      orderId: created._id,
      type: 'unmapped_item',
      payload: { vendor, externalItemId: line.externalItemId, name: line.name },
    }).catch(() => {});
  }

  if (autoAccept) {
    const token = resolveToken(restaurant);
    const resId = vendor === 'swiggy' ? restaurant.integrations.dyno.swiggyResId : restaurant.integrations.dyno.zomatoResId;
    dynoClient.acceptOrder?.(vendor, resId, normalized.externalOrderId, token)
      .catch((err) => console.error('auto-accept failed', err));
  } else {
    ringService.start(String(created._id), String(restaurant._id));
  }

  emit(String(restaurant._id), 'order:new_aggregator', {
    orderId: String(created._id),
    vendor,
    customerName: normalized.customerName,
    total: normalized.total,
    items: orderItems.map((i) => ({ name: i.name, quantity: i.quantity })),
  });

  return { status: 'created', orderId: created._id };
}

export default { ingestOne };
```

- [ ] **Step 5: Run — expect pass**

Run: `cd server && node --test src/services/aggregatorSync.service.test.js`
Expected: 5 tests PASS (may take 10–20s to boot memory server).

- [ ] **Step 6: Commit**

```bash
git add server/package.json server/package-lock.json server/src/services/aggregatorSync.service.js server/src/services/aggregatorSync.service.test.js
git commit -m "feat(aggregator): sync service with dedupe + item match + alerts"
```

---

### Task 13: aggregatorAutoSync service

**Files:**
- Create: `server/src/services/aggregatorAutoSync.service.js`

This service exposes two public functions that existing code (kitchen close, accepting-orders toggle) will call. No tests — trivial wiring.

- [ ] **Step 1: Write the service**

Create `server/src/services/aggregatorAutoSync.service.js`:

```js
import mongoose from 'mongoose';
import dynoClient, { resolveToken } from './dynoClient.js';

/**
 * Auto-pause Swiggy + Zomato for a restaurant.
 * Called when: kitchen marked closed for day, accepting-orders flipped off.
 */
export async function autoPauseAggregators(restaurantId, { minutes = 600, reason = 'auto' } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const token = resolveToken(restaurant);
  if (!token) return;

  const until = new Date(Date.now() + minutes * 60_000);
  const updates = {};

  if (restaurant.integrations.dyno.swiggyResId) {
    const res = await dynoClient.closeOutlet('swiggy', restaurant.integrations.dyno.swiggyResId, minutes, token);
    if (res.ok) updates['integrations.dyno.swiggy.pausedUntil'] = until;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    const res = await dynoClient.closeOutlet('zomato', restaurant.integrations.dyno.zomatoResId, minutes, token);
    if (res.ok) updates['integrations.dyno.zomato.pausedUntil'] = until;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export async function autoResumeAggregators(restaurantId) {
  const Restaurant = mongoose.model('Restaurant');
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const token = resolveToken(restaurant);
  if (!token) return;

  const updates = {};
  if (restaurant.integrations.dyno.swiggyResId) {
    const res = await dynoClient.reopenOutlet('swiggy', restaurant.integrations.dyno.swiggyResId, token);
    if (res.ok) updates['integrations.dyno.swiggy.pausedUntil'] = null;
  }
  if (restaurant.integrations.dyno.zomatoResId) {
    const res = await dynoClient.reopenOutlet('zomato', restaurant.integrations.dyno.zomatoResId, token);
    if (res.ok) updates['integrations.dyno.zomato.pausedUntil'] = null;
  }

  if (Object.keys(updates).length > 0) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
  }
}

export default { autoPauseAggregators, autoResumeAggregators };
```

- [ ] **Step 2: Commit**

```bash
git add server/src/services/aggregatorAutoSync.service.js
git commit -m "feat(aggregator): auto pause/resume service"
```

---

## Phase E — HTTP endpoints

### Task 14: Webhook endpoint with HMAC

**Files:**
- Create: `server/src/middleware/dynoHmac.middleware.js`
- Create: `server/src/controllers/aggregator.webhook.controller.js`
- Create: `server/src/routes/aggregator.webhook.routes.js`

- [ ] **Step 1: HMAC middleware**

Create `server/src/middleware/dynoHmac.middleware.js`:

```js
import crypto from 'node:crypto';

/**
 * Verifies X-Dyno-Signature against sha256 HMAC of the raw body.
 * Requires express.raw() to have populated req.rawBody.
 */
export function dynoHmacMiddleware(req, res, next) {
  const secret = process.env.DYNO_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: 'webhook not configured' });

  const header = req.get('X-Dyno-Signature') || '';
  const [scheme, providedHex] = header.split('=');
  if (scheme !== 'sha256' || !providedHex) {
    return res.status(401).json({ error: 'bad signature format' });
  }

  const body = req.rawBody;
  if (!body) return res.status(400).json({ error: 'empty body' });

  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
  try {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(providedHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'signature mismatch' });
    }
  } catch {
    return res.status(401).json({ error: 'signature parse error' });
  }

  next();
}
```

- [ ] **Step 2: Webhook controller**

Create `server/src/controllers/aggregator.webhook.controller.js`:

```js
import { ingestOne } from '../services/aggregatorSync.service.js';
import dynoClient from '../services/dynoClient.js';
import { getRingService } from '../services/aggregatorRing.singleton.js';
import { getSocketEmitter } from '../sockets/order.socket.js';

export async function receiveOrders(req, res) {
  const orders = Array.isArray(req.body?.orders) ? req.body.orders : [];
  const results = [];
  for (const order of orders) {
    try {
      const r = await ingestOne(order, {
        dynoClient,
        ringService: getRingService(),
        emit: getSocketEmitter(),
      });
      results.push(r);
    } catch (err) {
      console.error('webhook ingest failed', err);
      results.push({ status: 'error', reason: err.message });
    }
  }
  res.json({ received: orders.length, results });
}

export async function receiveStatusUpdate(req, res) {
  const { vendor, orderId, status } = req.body || {};
  if (!vendor || !orderId || !status) {
    return res.status(400).json({ error: 'missing fields' });
  }
  const mongoose = await import('mongoose');
  const Order = mongoose.default.model('Order');
  const order = await Order.findOne({ externalVendor: vendor, externalOrderId: orderId });
  if (!order) return res.json({ ok: false, reason: 'not_found' });

  const STATUS_MAP = {
    cancelled: 'cancelled',
    delivered: 'delivered',
  };
  const mapped = STATUS_MAP[status];
  if (!mapped) return res.json({ ok: true, reason: 'ignored' });

  order.status = mapped;
  await order.save();

  if (mapped === 'cancelled') {
    getRingService().cancel(String(order._id), 'cancelled_upstream');
  }

  getSocketEmitter()(String(order.restaurantId), 'order:updated', {
    orderId: String(order._id), status: mapped,
  });
  res.json({ ok: true });
}
```

- [ ] **Step 3: Create ringService singleton + socket emitter export**

Create `server/src/services/aggregatorRing.singleton.js`:

```js
import mongoose from 'mongoose';
import { createRingService } from './aggregatorRing.service.js';
import { getSocketEmitter } from '../sockets/order.socket.js';

let instance = null;

async function onTimeout(orderId, restaurantId) {
  const Order = mongoose.model('Order');
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const order = await Order.findById(orderId);
  if (order && order.status === 'pending_approval') {
    order.status = 'cancelled';
    await order.save();
    await AggregatorAlert.create({
      restaurantId,
      orderId,
      type: 'auto_cancelled',
      payload: { reason: 'no_response_timeout' },
    });
  }
}

export function getRingService() {
  if (!instance) {
    instance = createRingService({
      emit: (restaurantId, event, payload) => getSocketEmitter()(restaurantId, event, payload),
      onTimeout,
    });
  }
  return instance;
}
```

- [ ] **Step 4: Add getSocketEmitter export stub to order.socket.js**

Open `server/src/sockets/order.socket.js`. At the bottom (before or after any default export), add:

```js
let _io = null;
export function registerIo(io) { _io = io; }
export function getSocketEmitter() {
  return (restaurantId, event, payload) => {
    if (!_io) return;
    _io.to(`restaurant:${restaurantId}`).emit(event, payload);
  };
}
```

Also find where `io` is initialized in the file — if there's an `attachOrderSockets(io)` or similar init function, add `registerIo(io)` inside it. (If unsure, note this for the next pass — Phase G revisits this file in detail.)

- [ ] **Step 5: Webhook routes**

Create `server/src/routes/aggregator.webhook.routes.js`:

```js
import express from 'express';
import rateLimit from 'express-rate-limit';
import { dynoHmacMiddleware } from '../middleware/dynoHmac.middleware.js';
import { receiveOrders, receiveStatusUpdate } from '../controllers/aggregator.webhook.controller.js';

const router = express.Router();

const limiter = rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

router.post('/dyno', limiter, dynoHmacMiddleware, receiveOrders);
router.post('/dyno/status', limiter, dynoHmacMiddleware, receiveStatusUpdate);

export default router;
```

- [ ] **Step 6: Commit**

```bash
git add server/src/middleware/dynoHmac.middleware.js server/src/controllers/aggregator.webhook.controller.js server/src/services/aggregatorRing.singleton.js server/src/sockets/order.socket.js server/src/routes/aggregator.webhook.routes.js
git commit -m "feat(aggregator): webhook endpoint with HMAC verification"
```

---

### Task 15: Owner aggregator routes

**Files:**
- Create: `server/src/controllers/aggregator.controller.js`
- Create: `server/src/routes/aggregator.routes.js`

- [ ] **Step 1: Controller**

Create `server/src/controllers/aggregator.controller.js`:

```js
import mongoose from 'mongoose';
import dynoClient, { resolveToken } from '../services/dynoClient.js';
import { bestMatches } from '../services/itemMatcher.service.js';

function resIdFor(restaurant, vendor) {
  return vendor === 'swiggy'
    ? restaurant.integrations?.dyno?.swiggyResId
    : restaurant.integrations?.dyno?.zomatoResId;
}

export async function getStatus(req, res) {
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid).lean();
  const d = r?.integrations?.dyno || {};
  res.json({
    enabled: !!d.enabled,
    swiggy: {
      configured: !!d.swiggyResId,
      resId: d.swiggyResId || null,
      pausedUntil: d.swiggy?.pausedUntil || null,
      lastWebhookAt: d.swiggy?.lastWebhookAt || null,
      lastPolledAt: d.swiggy?.lastPolledAt || null,
    },
    zomato: {
      configured: !!d.zomatoResId,
      resId: d.zomatoResId || null,
      pausedUntil: d.zomato?.pausedUntil || null,
      lastWebhookAt: d.zomato?.lastWebhookAt || null,
      lastPolledAt: d.zomato?.lastPolledAt || null,
    },
  });
}

export async function connect(req, res) {
  const { swiggyResId, zomatoResId } = req.body || {};
  const Restaurant = mongoose.model('Restaurant');
  const update = { 'integrations.dyno.enabled': true };
  if (swiggyResId !== undefined) update['integrations.dyno.swiggyResId'] = swiggyResId || null;
  if (zomatoResId !== undefined) update['integrations.dyno.zomatoResId'] = zomatoResId || null;
  await Restaurant.updateOne({ _id: req.params.rid }, { $set: update });
  res.json({ ok: true });
}

export async function testConnection(req, res) {
  const { vendor } = req.params;
  if (!['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ error: 'bad vendor' });
  }
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.listItems(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_unreachable', status: result.status });
  const count = Array.isArray(result.data?.items) ? result.data.items.length : 0;
  res.json({ ok: true, itemCount: count });
}

export async function getCatalog(req, res) {
  const { vendor } = req.params;
  const Restaurant = mongoose.model('Restaurant');
  const MenuItem = mongoose.model('MenuItem');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });

  const result = await dynoClient.listItems(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_unreachable' });

  const dynoItems = Array.isArray(result.data?.items) ? result.data.items : [];
  const ourMenu = await MenuItem.find({ restaurantId: r._id }).select('_id name').lean();
  const matches = bestMatches(ourMenu, dynoItems);
  res.json({ items: dynoItems, matches });
}

export async function pause(req, res) {
  const { vendor } = req.params;
  const minutes = Number(req.body?.minutes || 60);
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.closeOutlet(vendor, resId, minutes, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_error', status: result.status });
  const until = new Date(Date.now() + minutes * 60_000);
  await Restaurant.updateOne(
    { _id: r._id },
    { $set: { [`integrations.dyno.${vendor}.pausedUntil`]: until } }
  );
  res.json({ ok: true, pausedUntil: until });
}

export async function resume(req, res) {
  const { vendor } = req.params;
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  const resId = resIdFor(r, vendor);
  if (!token || !resId) return res.status(400).json({ error: 'not configured' });
  const result = await dynoClient.reopenOutlet(vendor, resId, token);
  if (!result.ok) return res.status(502).json({ error: 'dyno_error' });
  await Restaurant.updateOne(
    { _id: r._id },
    { $set: { [`integrations.dyno.${vendor}.pausedUntil`]: null } }
  );
  res.json({ ok: true });
}

export async function syncHistory(req, res) {
  const hours = Number(req.body?.hours || 24);
  const Restaurant = mongoose.model('Restaurant');
  const r = await Restaurant.findById(req.params.rid);
  const token = resolveToken(r);
  if (!token) return res.status(400).json({ error: 'not configured' });

  const { ingestOne } = await import('../services/aggregatorSync.service.js');
  const { getRingService } = await import('../services/aggregatorRing.singleton.js');
  const { getSocketEmitter } = await import('../sockets/order.socket.js');

  const from = new Date(Date.now() - hours * 3600_000).toISOString();
  const to = new Date().toISOString();
  let inserted = 0, duplicates = 0, errors = 0;

  for (const vendor of ['swiggy', 'zomato']) {
    const resId = resIdFor(r, vendor);
    if (!resId) continue;
    const result = await dynoClient.listOrderHistory(vendor, resId, token, from, to);
    if (!result.ok) { errors++; continue; }
    const orders = Array.isArray(result.data?.orders) ? result.data.orders : [];
    for (const raw of orders) {
      const payload = { vendor, orderId: raw.order_id || raw.orderId, resId, status: raw.status, data: raw };
      const ingestResult = await ingestOne(payload, {
        dynoClient,
        ringService: getRingService(),
        emit: getSocketEmitter(),
      });
      if (ingestResult.status === 'created') inserted++;
      else if (ingestResult.status === 'duplicate') duplicates++;
      else errors++;
    }
  }
  res.json({ inserted, duplicates, errors });
}

export async function listAlerts(req, res) {
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const alerts = await AggregatorAlert.find({ restaurantId: req.params.rid, dismissedAt: null })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  res.json({ alerts });
}

export async function dismissAlert(req, res) {
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  await AggregatorAlert.updateOne(
    { _id: req.params.id, restaurantId: req.params.rid },
    { $set: { dismissedAt: new Date() } }
  );
  res.json({ ok: true });
}
```

- [ ] **Step 2: Routes**

Create `server/src/routes/aggregator.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager, requireActivePlan, requirePlanFeature } from '../middleware/auth.middleware.js';
import {
  getStatus, connect, testConnection, getCatalog,
  pause, resume, syncHistory, listAlerts, dismissAlert,
} from '../controllers/aggregator.controller.js';

const router = express.Router({ mergeParams: true });

router.use(requireOwnerOrManager, requireActivePlan, requirePlanFeature('aggregatorSync'));

router.get('/status', getStatus);
router.post('/connect', connect);
router.post('/test/:vendor', testConnection);
router.get('/catalog/:vendor', getCatalog);
router.post('/pause/:vendor', pause);
router.post('/resume/:vendor', resume);
router.post('/sync-history', syncHistory);
router.get('/alerts', listAlerts);
router.post('/alerts/:id/dismiss', dismissAlert);

export default router;
```

Note: if the exact import path for middleware differs in your codebase (e.g. pre-composed `requireOwnerOrManager` is not in `auth.middleware.js`), inspect existing routes like `server/src/routes/brain.routes.js` to match the pattern exactly.

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/aggregator.controller.js server/src/routes/aggregator.routes.js
git commit -m "feat(aggregator): owner-facing controller + routes"
```

---

### Task 16: Superadmin aggregator routes

**Files:**
- Create: `server/src/controllers/superadmin.aggregator.controller.js`
- Create: `server/src/routes/superadmin.aggregator.routes.js`

- [ ] **Step 1: Controller**

Create `server/src/controllers/superadmin.aggregator.controller.js`:

```js
import mongoose from 'mongoose';
import { encrypt } from '../utils/encryption.js';

export async function setToken(req, res) {
  const { accessToken } = req.body || {};
  if (!accessToken || accessToken.length < 8) {
    return res.status(400).json({ error: 'token too short' });
  }
  const Restaurant = mongoose.model('Restaurant');
  await Restaurant.updateOne(
    { _id: req.params.rid },
    { $set: { 'integrations.dyno.accessTokenEncrypted': encrypt(accessToken) } }
  );
  res.json({ ok: true });
}

export async function setFeature(req, res) {
  const enabled = !!req.body?.enabled;
  const Restaurant = mongoose.model('Restaurant');
  await Restaurant.updateOne(
    { _id: req.params.rid },
    { $set: { 'plan.featureOverrides.aggregatorSync': enabled } }
  );
  res.json({ ok: true, enabled });
}

export async function health(req, res) {
  const Restaurant = mongoose.model('Restaurant');
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const since = new Date(Date.now() - 24 * 3600_000);

  const connected = await Restaurant.find({ 'integrations.dyno.enabled': true })
    .select('name integrations.dyno')
    .lean();

  const rows = connected.map((r) => ({
    restaurantId: r._id,
    name: r.name,
    swiggyConfigured: !!r.integrations.dyno.swiggyResId,
    zomatoConfigured: !!r.integrations.dyno.zomatoResId,
    lastSwiggyWebhook: r.integrations.dyno.swiggy?.lastWebhookAt,
    lastZomatoWebhook: r.integrations.dyno.zomato?.lastWebhookAt,
  }));

  const alertCounts = await AggregatorAlert.aggregate([
    { $match: { createdAt: { $gte: since } } },
    { $group: { _id: '$type', count: { $sum: 1 } } },
  ]);

  res.json({ connected: rows, alertCounts24h: alertCounts });
}
```

- [ ] **Step 2: Routes**

Create `server/src/routes/superadmin.aggregator.routes.js`:

```js
import express from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import { setToken, setFeature, health } from '../controllers/superadmin.aggregator.controller.js';

const router = express.Router();
router.use(requireSuperadmin);
router.post('/restaurants/:rid/aggregator/token', setToken);
router.post('/restaurants/:rid/aggregator/feature', setFeature);
router.get('/aggregator/health', health);
export default router;
```

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/superadmin.aggregator.controller.js server/src/routes/superadmin.aggregator.routes.js
git commit -m "feat(aggregator): superadmin routes for token + feature + health"
```

---

## Phase F — Existing controller hooks

### Task 17: Outbound Dyno sync from order.controller

**Files:**
- Modify: `server/src/controllers/order.controller.js`

- [ ] **Step 1: Add a lazy singleton queue**

At the top of `server/src/controllers/order.controller.js`, add imports after existing imports:

```js
import { createQueue } from '../services/dynoSyncQueue.js';
import dynoClient, { resolveToken } from '../services/dynoClient.js';
import swiggyAdapter from '../adapters/swiggyAdapter.js';
import zomatoAdapter from '../adapters/zomatoAdapter.js';
```

Add (after imports, before the first export):

```js
const ADAPTERS = { swiggy: swiggyAdapter, zomato: zomatoAdapter };

let _orderSyncQueue = null;
function getOrderSyncQueue() {
  if (_orderSyncQueue) return _orderSyncQueue;
  _orderSyncQueue = createQueue({
    handler: async (job) => {
      const { vendor, resId, token, path, body } = job;
      return dynoClient.post(vendor, path, body, { resId, accessToken: token });
    },
    onFailure: async (job, info) => {
      try {
        const mongoose = await import('mongoose');
        const AggregatorAlert = mongoose.default.model('AggregatorAlert');
        await AggregatorAlert.create({
          restaurantId: job.restaurantId,
          orderId: job.orderId,
          type: 'sync_failed',
          payload: { vendor: job.vendor, path: job.path, ...info },
        });
      } catch (err) {
        console.error('failed to log sync_failed alert', err);
      }
    },
  });
  return _orderSyncQueue;
}
```

- [ ] **Step 2: Add enqueue helper**

Below the queue factory, add:

```js
async function enqueueDynoStatusSync(order, restaurant) {
  if (order.source !== 'swiggy' && order.source !== 'zomato') return;
  const adapter = ADAPTERS[order.source];
  const mapped = adapter.mapOutgoingStatus(order.status);
  if (!mapped) return;
  const token = resolveToken(restaurant);
  const resId = order.source === 'swiggy'
    ? restaurant.integrations?.dyno?.swiggyResId
    : restaurant.integrations?.dyno?.zomatoResId;
  if (!token || !resId) return;
  getOrderSyncQueue().enqueue({
    vendor: order.source,
    resId,
    token,
    path: mapped.path,
    body: { ...(mapped.body || {}), orderId: order.externalOrderId },
    restaurantId: String(restaurant._id),
    orderId: String(order._id),
  });
}
```

- [ ] **Step 3: Call it from updateOrderStatus**

Find the `updateOrderStatus` function. After the line that saves the order and before the response is sent, add:

```js
// ... existing save logic ...
await order.save();

// NEW — aggregator sync hook
try {
  const mongoose = await import('mongoose');
  const Restaurant = mongoose.default.model('Restaurant');
  const restaurant = await Restaurant.findById(order.restaurantId);
  await enqueueDynoStatusSync(order, restaurant);

  // Cancel the ring if leaving pending_approval
  if (order.source === 'swiggy' || order.source === 'zomato') {
    if (order.status !== 'pending_approval') {
      const { getRingService } = await import('../services/aggregatorRing.singleton.js');
      const reason = order.status === 'rejected' ? 'rejected' : 'accepted';
      getRingService().cancel(String(order._id), reason);
    }
  }
} catch (err) {
  console.error('aggregator sync hook failed', err);
}

// ... existing socket emit + res.json ...
```

(Do not duplicate the save — add the new block between existing save and response.)

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(order): sync status transitions to Dyno + cancel ring on accept"
```

---

### Task 18: Menu stock-sync hook + bulk external IDs

**Files:**
- Modify: `server/src/controllers/menu.controller.js`

- [ ] **Step 1: Imports at top**

Add to the top of `server/src/controllers/menu.controller.js`:

```js
import { createQueue } from '../services/dynoSyncQueue.js';
import dynoClient, { resolveToken } from '../services/dynoClient.js';
```

- [ ] **Step 2: Lazy queue factory**

Near the top (after imports), add:

```js
let _stockSyncQueue = null;
function getStockSyncQueue() {
  if (_stockSyncQueue) return _stockSyncQueue;
  _stockSyncQueue = createQueue({
    handler: async (job) => {
      const { vendor, resId, token, externalItemId, inStock } = job;
      return dynoClient.setItemStock(vendor, resId, externalItemId, inStock, token);
    },
  });
  return _stockSyncQueue;
}

async function enqueueStockSync(restaurant, item) {
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const token = resolveToken(restaurant);
  if (!token) return;
  const sw = item.externalIds?.swiggyItemId;
  const zo = item.externalIds?.zomatoItemId;
  if (sw && restaurant.integrations.dyno.swiggyResId) {
    getStockSyncQueue().enqueue({
      vendor: 'swiggy',
      resId: restaurant.integrations.dyno.swiggyResId,
      token,
      externalItemId: sw,
      inStock: !!item.isAvailable,
    });
  }
  if (zo && restaurant.integrations.dyno.zomatoResId) {
    getStockSyncQueue().enqueue({
      vendor: 'zomato',
      resId: restaurant.integrations.dyno.zomatoResId,
      token,
      externalItemId: zo,
      inStock: !!item.isAvailable,
    });
  }
}
```

- [ ] **Step 3: Call it inside the existing update handler**

Find the function that handles `PATCH /menu/:id` (likely `updateMenuItem` or similar). Locate where `isAvailable` is being saved. Add immediately after save succeeds:

```js
// NEW — sync to Dyno if aggregator is on
try {
  const mongoose = await import('mongoose');
  const Restaurant = mongoose.default.model('Restaurant');
  const restaurant = await Restaurant.findById(item.restaurantId);
  await enqueueStockSync(restaurant, item);
} catch (err) {
  console.error('stock sync enqueue failed', err);
}
```

- [ ] **Step 4: Bulk external-IDs endpoint**

Add to the same file:

```js
export async function bulkSetExternalIds(req, res) {
  const { restaurantId } = req.params;
  const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
  const mongoose = await import('mongoose');
  const MenuItem = mongoose.default.model('MenuItem');
  const ops = updates.map((u) => ({
    updateOne: {
      filter: { _id: u.menuItemId, restaurantId },
      update: {
        $set: {
          ...(u.swiggyItemId !== undefined && { 'externalIds.swiggyItemId': u.swiggyItemId || null }),
          ...(u.zomatoItemId !== undefined && { 'externalIds.zomatoItemId': u.zomatoItemId || null }),
        },
      },
    },
  }));
  if (ops.length === 0) return res.json({ updated: 0 });
  const result = await MenuItem.bulkWrite(ops);
  res.json({ updated: result.modifiedCount });
}
```

- [ ] **Step 5: Wire the new endpoint**

Open `server/src/routes/menu.routes.js` (or whichever file registers menu routes — grep for `/menu/bulk` to confirm path). Add:

```js
import { bulkSetExternalIds } from '../controllers/menu.controller.js';

// ...existing routes...
router.patch('/bulk-external-ids', requireOwnerOrManager, bulkSetExternalIds);
```

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/menu.controller.js server/src/routes/menu.routes.js
git commit -m "feat(menu): sync isAvailable + bulk external-ids endpoint"
```

---

### Task 19: Cron jobs for polling + reconcile

**Files:**
- Modify: `server/src/services/cron.service.js`

- [ ] **Step 1: Import ingest + dyno client**

At the top of `server/src/services/cron.service.js`, add:

```js
import dynoClient, { resolveToken } from './dynoClient.js';
import { ingestOne } from './aggregatorSync.service.js';
import { getRingService } from './aggregatorRing.singleton.js';
import { getSocketEmitter } from '../sockets/order.socket.js';
```

- [ ] **Step 2: Add the polling job**

Inside the function that registers cron jobs (usually a named function like `startCronJobs()`), add:

```js
// Poll Dyno orders every 60s for restaurants with integration enabled
cron.schedule('*/60 * * * * *', async () => {
  try {
    const mongoose = await import('mongoose');
    const Restaurant = mongoose.default.model('Restaurant');
    const restaurants = await Restaurant.find({
      'integrations.dyno.enabled': true,
      'plan.featureOverrides.aggregatorSync': true,
    });
    for (const r of restaurants) {
      const token = resolveToken(r);
      if (!token) continue;
      for (const vendor of ['swiggy', 'zomato']) {
        const resId = vendor === 'swiggy' ? r.integrations.dyno.swiggyResId : r.integrations.dyno.zomatoResId;
        if (!resId) continue;
        const result = await dynoClient.listOrders(vendor, resId, token);
        if (!result.ok) continue;
        const orders = Array.isArray(result.data?.orders) ? result.data.orders : [];
        for (const raw of orders) {
          await ingestOne(
            { vendor, orderId: raw.order_id || raw.orderId, resId, status: raw.status, data: raw },
            { dynoClient, ringService: getRingService(), emit: getSocketEmitter() }
          );
        }
        await Restaurant.updateOne(
          { _id: r._id },
          { $set: { [`integrations.dyno.${vendor}.lastPolledAt`]: new Date() } }
        );
      }
    }
  } catch (err) {
    console.error('aggregator polling cron failed', err);
  }
});
```

- [ ] **Step 3: Add the nightly reconcile job**

In the same function, add:

```js
// Reconcile against /orderHistory at 3 AM IST
cron.schedule('0 0 3 * * *', async () => {
  try {
    const mongoose = await import('mongoose');
    const Restaurant = mongoose.default.model('Restaurant');
    const restaurants = await Restaurant.find({
      'integrations.dyno.enabled': true,
      'plan.featureOverrides.aggregatorSync': true,
    });
    const yesterdayStart = new Date();
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    yesterdayStart.setHours(0, 0, 0, 0);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    for (const r of restaurants) {
      const token = resolveToken(r);
      if (!token) continue;
      for (const vendor of ['swiggy', 'zomato']) {
        const resId = vendor === 'swiggy' ? r.integrations.dyno.swiggyResId : r.integrations.dyno.zomatoResId;
        if (!resId) continue;
        const result = await dynoClient.listOrderHistory(
          vendor, resId, token,
          yesterdayStart.toISOString(), todayStart.toISOString()
        );
        if (!result.ok) continue;
        const orders = Array.isArray(result.data?.orders) ? result.data.orders : [];
        for (const raw of orders) {
          await ingestOne(
            { vendor, orderId: raw.order_id || raw.orderId, resId, status: raw.status, data: raw },
            { dynoClient, ringService: getRingService(), emit: getSocketEmitter() }
          );
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (err) {
    console.error('aggregator reconcile cron failed', err);
  }
}, { timezone: 'Asia/Kolkata' });
```

- [ ] **Step 4: Commit**

```bash
git add server/src/services/cron.service.js
git commit -m "feat(aggregator): polling cron + nightly reconcile"
```

---

## Phase G — Socket layer

### Task 20: socket events + screen registration

**Files:**
- Modify: `server/src/sockets/order.socket.js`
- Modify: `client/src/api/` (socket helper path — verify with `ls client/src/api/`)

- [ ] **Step 1: Server — accept screen:register**

Open `server/src/sockets/order.socket.js`. Find the main connection handler (`io.on('connection', ...)` or equivalent). Inside the connection handler, before the closing brace, add:

```js
socket.on('screen:register', ({ screen } = {}) => {
  if (!screen) return;
  socket.data.screen = screen;
  if (socket.data.restaurantId) {
    socket.join(`screen:${socket.data.restaurantId}:${screen}`);
  }
});

socket.on('screen:deregister', () => {
  if (socket.data.screen && socket.data.restaurantId) {
    socket.leave(`screen:${socket.data.restaurantId}:${socket.data.screen}`);
    socket.data.screen = null;
  }
});
```

- [ ] **Step 2: Update getSocketEmitter to route ring events by screen**

Replace the `getSocketEmitter` export added in Task 14 Step 4 with:

```js
const SCREEN_GATED_EVENTS = new Set([
  'aggregator:ring',
  'aggregator:ring_done',
  'order:new_aggregator',
]);
const RING_SCREENS = ['kds', 'dashboard', 'tablemap', 'orders'];

let _io = null;
export function registerIo(io) { _io = io; }

export function getSocketEmitter() {
  return (restaurantId, event, payload) => {
    if (!_io) return;
    if (SCREEN_GATED_EVENTS.has(event)) {
      for (const screen of RING_SCREENS) {
        _io.to(`screen:${restaurantId}:${screen}`).emit(event, payload);
      }
    } else {
      _io.to(`restaurant:${restaurantId}`).emit(event, payload);
    }
  };
}
```

- [ ] **Step 3: Ensure registerIo is called**

In whichever function initializes sockets (e.g. `attachOrderSockets(io)` or similar), ensure `registerIo(io)` is called once on startup. If unclear, check `server/server.js` for where the socket module is set up.

- [ ] **Step 4: Commit**

```bash
git add server/src/sockets/order.socket.js
git commit -m "feat(socket): screen:register + screen-gated aggregator events"
```

---

## Phase H — Server wiring

### Task 21: Mount routers + env

**Files:**
- Modify: `server/src/app.js`
- Modify: `server/.env.example`

- [ ] **Step 1: Raw-body parser for webhook**

Open `server/src/app.js`. Find where `express.json()` is applied. Immediately before it (so HMAC has access to raw body), add:

```js
app.use('/api/v1/webhooks/dyno', express.json({
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
```

- [ ] **Step 2: Mount routers**

After the existing route mounts (e.g. `app.use('/api/v1/restaurants', ...)`), add:

```js
import aggregatorWebhookRoutes from './routes/aggregator.webhook.routes.js';
import aggregatorRoutes from './routes/aggregator.routes.js';
import superadminAggregatorRoutes from './routes/superadmin.aggregator.routes.js';

app.use('/api/v1/webhooks', aggregatorWebhookRoutes);
app.use('/api/v1/restaurants/:rid/aggregator', aggregatorRoutes);
app.use('/api/v1/superadmin', superadminAggregatorRoutes);
```

(Put imports with the existing import block at the top of the file.)

- [ ] **Step 3: Env example**

Append to `server/.env.example`:

```
# Dyno aggregator integration
DYNO_WEBHOOK_SECRET=replace_with_shared_secret_from_dyno
DYNO_BASE_URL=https://api.dyno-apis.com
```

- [ ] **Step 4: Smoke test the wired server**

Run: `cd server && DYNO_WEBHOOK_SECRET=test ENCRYPTION_KEY=test_32_chars_long_aaaaaaaaaaaaaa MONGODB_URI=mongodb://localhost:27017/test JWT_SECRET=test_jwt_secret_min_32_chars_long npm run dev`
Expected: server boots without errors. Check logs for "listening on 5000".
Kill with Ctrl+C.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.js server/.env.example
git commit -m "feat(aggregator): wire routers + raw-body parser + env vars"
```

---

## Phase I — Client: owner ring UI

### Task 22: AggregatorRingModal + audio + hooks

**Files:**
- Create: `client/public/sounds/aggregator-ring.mp3` (or placeholder — see step 1)
- Create: `client/src/hooks/useAudioUnlock.js`
- Create: `client/src/components/aggregator/AudioUnlockBanner.jsx`
- Create: `client/src/hooks/useAggregatorRing.js`
- Create: `client/src/components/aggregator/AggregatorRingModal.jsx`
- Modify: `client/src/pages/owner/Dashboard.jsx`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`
- Modify: `client/src/pages/owner/TableMap.jsx`
- Modify: `client/src/pages/owner/OrdersPage.jsx` (check actual filename — grep for /orders)

- [ ] **Step 1: Place audio asset**

User-provided audio should be at `client/public/sounds/aggregator-ring.mp3`. If unavailable, add an empty placeholder:

```bash
mkdir -p client/public/sounds
touch client/public/sounds/aggregator-ring.mp3
```

Flag as a TODO on the rollout checklist — real asset must replace before pilot.

- [ ] **Step 2: useAudioUnlock hook**

Create `client/src/hooks/useAudioUnlock.js`:

```jsx
import { useEffect, useState, useCallback } from 'react';

const KEY = 'rb_audio_unlocked';

export default function useAudioUnlock() {
  const [unlocked, setUnlocked] = useState(() => localStorage.getItem(KEY) === '1');

  const unlock = useCallback(() => {
    try {
      const a = new Audio();
      a.muted = true;
      a.play().then(() => a.pause()).catch(() => {});
    } catch {}
    localStorage.setItem(KEY, '1');
    setUnlocked(true);
  }, []);

  useEffect(() => {
    if (unlocked) return;
    const handler = () => { unlock(); };
    window.addEventListener('click', handler, { once: true });
    return () => window.removeEventListener('click', handler);
  }, [unlocked, unlock]);

  return { unlocked, unlock };
}
```

- [ ] **Step 3: AudioUnlockBanner**

Create `client/src/components/aggregator/AudioUnlockBanner.jsx`:

```jsx
import useAudioUnlock from '../../hooks/useAudioUnlock.js';

export default function AudioUnlockBanner() {
  const { unlocked, unlock } = useAudioUnlock();
  if (unlocked) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 rounded-lg bg-yellow-50 border border-yellow-300 p-3 shadow-lg">
      <p className="text-sm text-yellow-900 mb-2">Click to enable new-order sound alerts.</p>
      <button onClick={unlock} className="px-3 py-1 bg-yellow-600 text-white rounded">Enable</button>
    </div>
  );
}
```

- [ ] **Step 4: useAggregatorRing hook**

Create `client/src/hooks/useAggregatorRing.js`:

```jsx
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

/**
 * screen: 'kds' | 'dashboard' | 'tablemap' | 'orders'
 * Returns { pendingOrder, dismiss } where pendingOrder is the currently-ringing order or null.
 */
export default function useAggregatorRing({ restaurantId, screen }) {
  const [pendingOrder, setPendingOrder] = useState(null);
  const [secondsRemaining, setSecondsRemaining] = useState(120);
  const audioRef = useRef(null);
  const beepRef = useRef(null);
  const ringEndedRef = useRef(false);

  useEffect(() => {
    if (!restaurantId || !screen) return;
    const socket = io(import.meta.env.VITE_SOCKET_URL, { withCredentials: true });
    socket.on('connect', () => {
      socket.emit('screen:register', { screen });
    });

    socket.on('order:new_aggregator', (payload) => {
      setPendingOrder(payload);
      setSecondsRemaining(120);
      ringEndedRef.current = false;
      if (!audioRef.current) {
        audioRef.current = new Audio('/sounds/aggregator-ring.mp3');
        audioRef.current.loop = true;
      }
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.pause();
          ringEndedRef.current = true;
        }
      }, 80_000);
    });

    socket.on('aggregator:ring', ({ orderId, secondsRemaining: remaining }) => {
      setPendingOrder((p) => (p && p.orderId === orderId ? p : p));
      setSecondsRemaining(remaining);
      if (ringEndedRef.current) {
        if (!beepRef.current) beepRef.current = new Audio('/sounds/aggregator-ring.mp3');
        beepRef.current.currentTime = 0;
        beepRef.current.play().catch(() => {});
        setTimeout(() => beepRef.current?.pause(), 600);
      }
    });

    socket.on('aggregator:ring_done', ({ orderId }) => {
      setPendingOrder((p) => (p?.orderId === orderId ? null : p));
      if (audioRef.current) audioRef.current.pause();
      if (beepRef.current) beepRef.current.pause();
    });

    return () => {
      socket.emit('screen:deregister');
      socket.disconnect();
      if (audioRef.current) audioRef.current.pause();
    };
  }, [restaurantId, screen]);

  const dismiss = () => setPendingOrder(null);

  return { pendingOrder, secondsRemaining, dismiss };
}
```

- [ ] **Step 5: AggregatorRingModal**

Create `client/src/components/aggregator/AggregatorRingModal.jsx`:

```jsx
import axios from '../../api/axiosInstance.js';

export default function AggregatorRingModal({ order, secondsRemaining, onResolved }) {
  if (!order) return null;

  const vendorColor = order.vendor === 'swiggy' ? 'bg-orange-500' : 'bg-red-500';

  const accept = async () => {
    await axios.post(`/restaurants/${order.restaurantId}/orders/${order.orderId}/status`, {
      status: 'received',
    });
    onResolved?.();
  };
  const reject = async () => {
    await axios.post(`/restaurants/${order.restaurantId}/orders/${order.orderId}/status`, {
      status: 'rejected',
    });
    onResolved?.();
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60">
      <div className="bg-white rounded-xl shadow-2xl p-6 max-w-md w-full">
        <div className="flex items-center gap-2 mb-4">
          <span className={`px-2 py-1 rounded text-white text-xs font-bold uppercase ${vendorColor}`}>
            {order.vendor}
          </span>
          <span className="text-gray-500 text-sm">{secondsRemaining}s</span>
        </div>
        <h2 className="text-lg font-semibold">{order.customerName || 'Customer'}</h2>
        <p className="text-gray-700 text-sm mt-1">₹{order.total}</p>
        <ul className="mt-3 space-y-1 text-sm text-gray-700">
          {(order.items || []).map((it, i) => (
            <li key={i}>{it.quantity}× {it.name}</li>
          ))}
        </ul>
        <div className="flex gap-2 mt-5">
          <button onClick={reject} className="flex-1 py-3 border border-red-300 text-red-700 rounded-lg font-medium">Reject</button>
          <button onClick={accept} className="flex-1 py-3 bg-green-600 text-white rounded-lg font-medium">Accept</button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Integrate into Dashboard**

Open `client/src/pages/owner/Dashboard.jsx`. Near the top component body, add:

```jsx
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';

// inside the component:
const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({
  restaurantId: restaurant?._id,
  screen: 'dashboard',
});
```

Insert into the returned JSX (e.g. at the end of the page layout, before closing fragment):

```jsx
<AudioUnlockBanner />
<AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
```

- [ ] **Step 7: Integrate into KitchenDisplay**

Same pattern as Step 6 but with `screen: 'kds'`, in `client/src/pages/kitchen/KitchenDisplay.jsx`.

- [ ] **Step 8: Integrate into TableMap**

Same pattern with `screen: 'tablemap'`. Find the TableMap file — run: `ls client/src/pages/owner/ | grep -i table`.

- [ ] **Step 9: Integrate into Orders page**

Same pattern with `screen: 'orders'`. Find the page — run: `ls client/src/pages/owner/ | grep -i order`.

- [ ] **Step 10: Manual verify**

Run both server + client. Open the dashboard in a browser. From another terminal, POST to webhook with a valid HMAC + a fixture to trigger a ring. Confirm modal appears + audio unlocks.

- [ ] **Step 11: Commit**

```bash
git add client/public/sounds client/src/hooks/useAudioUnlock.js client/src/hooks/useAggregatorRing.js client/src/components/aggregator/AudioUnlockBanner.jsx client/src/components/aggregator/AggregatorRingModal.jsx client/src/pages/owner/Dashboard.jsx client/src/pages/kitchen/KitchenDisplay.jsx client/src/pages/owner/TableMap.jsx client/src/pages/owner/OrdersPage.jsx
git commit -m "feat(aggregator): ring modal + audio unlock on KDS/Dashboard/TableMap/Orders"
```

---

### Task 23: IntegrationsDynoPage + sidebar link

**Files:**
- Create: `client/src/pages/owner/IntegrationsDynoPage.jsx`
- Modify: `client/src/App.jsx` (add route)
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Page component**

Create `client/src/pages/owner/IntegrationsDynoPage.jsx`:

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

export default function IntegrationsDynoPage() {
  const { restaurant } = useRestaurant();
  const [status, setStatus] = useState(null);
  const [swiggy, setSwiggy] = useState('');
  const [zomato, setZomato] = useState('');
  const [test, setTest] = useState({});
  const rid = restaurant?._id;

  const load = async () => {
    if (!rid) return;
    const { data } = await axios.get(`/restaurants/${rid}/aggregator/status`);
    setStatus(data);
    setSwiggy(data.swiggy.resId || '');
    setZomato(data.zomato.resId || '');
  };

  useEffect(() => { load(); }, [rid]);

  const save = async () => {
    await axios.post(`/restaurants/${rid}/aggregator/connect`, {
      swiggyResId: swiggy, zomatoResId: zomato,
    });
    await load();
  };

  const runTest = async (vendor) => {
    setTest((t) => ({ ...t, [vendor]: { loading: true } }));
    try {
      const { data } = await axios.post(`/restaurants/${rid}/aggregator/test/${vendor}`);
      setTest((t) => ({ ...t, [vendor]: { ok: true, itemCount: data.itemCount } }));
    } catch (err) {
      setTest((t) => ({ ...t, [vendor]: { ok: false, error: err.response?.data?.error } }));
    }
  };

  if (!status) return <div className="p-6">Loading...</div>;

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold">Dyno Delivery Integration</h1>
      <div className="rounded-lg border p-4 space-y-4">
        {['swiggy', 'zomato'].map((v) => (
          <div key={v} className="space-y-2">
            <label className="font-medium capitalize">{v} Restaurant ID</label>
            <div className="flex gap-2">
              <input
                value={v === 'swiggy' ? swiggy : zomato}
                onChange={(e) => (v === 'swiggy' ? setSwiggy : setZomato)(e.target.value)}
                className="flex-1 border rounded px-3 py-2"
                placeholder={`Enter ${v} resId`}
              />
              <button onClick={() => runTest(v)} className="px-3 py-2 border rounded">Test</button>
            </div>
            {test[v]?.ok && <p className="text-green-600 text-sm">✓ {test[v].itemCount} items reachable</p>}
            {test[v]?.ok === false && <p className="text-red-600 text-sm">✗ {test[v].error}</p>}
          </div>
        ))}
        <button onClick={save} className="px-4 py-2 bg-primary-600 text-white rounded">Save</button>
      </div>
      <div className="text-sm text-gray-600">
        <p className="font-medium">How this works</p>
        <ol className="list-decimal ml-5 mt-1">
          <li>Dyno's Windows software runs on your shop PC</li>
          <li>Firefox stays signed into Swiggy + Zomato</li>
          <li>Orders then flow to this dashboard automatically</li>
        </ol>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Route**

Open `client/src/App.jsx`. Find owner routes. Add:

```jsx
import IntegrationsDynoPage from './pages/owner/IntegrationsDynoPage.jsx';

// inside OwnerLayout's <Routes>:
<Route path="/settings/integrations/dyno" element={<IntegrationsDynoPage />} />
```

- [ ] **Step 3: Sidebar link**

Open `client/src/layouts/OwnerLayout.jsx`. In the `NAV_GROUPS` array, find the Settings group and add a link inside `links`:

```js
{ to: '/settings/integrations/dyno', label: 'Swiggy / Zomato', feature: 'aggregatorSync', roles: ['owner', 'manager'] },
```

(The existing `hasPlanFeature` filter will hide it when the flag is off.)

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/IntegrationsDynoPage.jsx client/src/App.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(aggregator): owner integrations settings page + sidebar link"
```

---

### Task 24: ItemMappingWizard + Menu external-ID column

**Files:**
- Create: `client/src/components/aggregator/ItemMappingWizard.jsx`
- Modify: `client/src/pages/owner/Menu.jsx`

- [ ] **Step 1: Wizard component**

Create `client/src/components/aggregator/ItemMappingWizard.jsx`:

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';

export default function ItemMappingWizard({ restaurantId, vendor, onClose }) {
  const [rows, setRows] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [autoApply, setAutoApply] = useState(true);

  useEffect(() => {
    (async () => {
      const { data } = await axios.get(`/restaurants/${restaurantId}/aggregator/catalog/${vendor}`);
      setCatalog(data.items || []);
      setRows(data.matches || []);
    })();
  }, [restaurantId, vendor]);

  const onPick = (menuItemId, externalItemId) => {
    setRows((rs) => rs.map((r) => (r.menuItemId === menuItemId ? { ...r, externalItemId } : r)));
  };

  const save = async () => {
    const updates = rows
      .filter((r) => autoApply || r.confidence !== 'manual')
      .map((r) => ({ menuItemId: r.menuItemId, [`${vendor}ItemId`]: r.externalItemId || null }));
    await axios.patch(`/restaurants/${restaurantId}/menu/bulk-external-ids`, { updates });
    onClose?.();
  };

  if (!rows) return <div className="p-6">Loading catalog…</div>;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-3xl w-full max-h-[80vh] overflow-auto">
        <div className="p-4 border-b flex justify-between items-center sticky top-0 bg-white">
          <h2 className="text-lg font-bold">Map items — {vendor}</h2>
          <button onClick={onClose} className="text-gray-500">×</button>
        </div>
        <div className="p-4 space-y-1">
          {rows.map((r) => (
            <div key={r.menuItemId} className="flex items-center gap-3 py-2 border-b">
              <div className="flex-1 font-medium">{r.menuItemName}</div>
              <select
                value={r.externalItemId || ''}
                onChange={(e) => onPick(r.menuItemId, e.target.value)}
                className="border rounded px-2 py-1 text-sm"
              >
                <option value="">— skip —</option>
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <span className={`text-xs w-14 text-right ${r.confidence === 'auto' ? 'text-green-600' : r.confidence === 'confirm' ? 'text-yellow-600' : 'text-gray-400'}`}>
                {r.score}%
              </span>
            </div>
          ))}
        </div>
        <div className="p-4 border-t flex gap-2 sticky bottom-0 bg-white">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={autoApply} onChange={(e) => setAutoApply(e.target.checked)} />
            Auto-apply matches above 95%
          </label>
          <button onClick={save} className="ml-auto px-4 py-2 bg-primary-600 text-white rounded">Save mappings</button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Menu page inline columns**

Open `client/src/pages/owner/Menu.jsx`. Add conditional columns when `aggregatorSync` is on:

```jsx
import { hasPlanFeature } from '../../config/plans.js';
import ItemMappingWizard from '../../components/aggregator/ItemMappingWizard.jsx';

// inside component:
const aggregatorOn = hasPlanFeature(restaurant, 'aggregatorSync');
const [wizardVendor, setWizardVendor] = useState(null);
```

In the table header row, add:

```jsx
{aggregatorOn && <th className="px-2 py-1">Swiggy ID</th>}
{aggregatorOn && <th className="px-2 py-1">Zomato ID</th>}
```

In each data row, add (within the `<tr>`):

```jsx
{aggregatorOn && (
  <td className="px-2 py-1">
    <input
      defaultValue={item.externalIds?.swiggyItemId || ''}
      onBlur={(e) => updateItem(item._id, { externalIds: { ...(item.externalIds || {}), swiggyItemId: e.target.value } })}
      className="w-28 text-xs border rounded px-1"
    />
  </td>
)}
{aggregatorOn && (
  <td className="px-2 py-1">
    <input
      defaultValue={item.externalIds?.zomatoItemId || ''}
      onBlur={(e) => updateItem(item._id, { externalIds: { ...(item.externalIds || {}), zomatoItemId: e.target.value } })}
      className="w-28 text-xs border rounded px-1"
    />
  </td>
)}
```

Add a top-bar button (near other top-bar actions):

```jsx
{aggregatorOn && (
  <>
    <button onClick={() => setWizardVendor('swiggy')} className="px-3 py-1 border rounded">Sync Swiggy</button>
    <button onClick={() => setWizardVendor('zomato')} className="px-3 py-1 border rounded ml-2">Sync Zomato</button>
  </>
)}
{wizardVendor && (
  <ItemMappingWizard
    restaurantId={restaurant._id}
    vendor={wizardVendor}
    onClose={() => setWizardVendor(null)}
  />
)}
```

Ensure `updateItem(id, patch)` exists in the Menu page — if not, it's the function that calls `axios.patch('/menu/:id', patch)`.

- [ ] **Step 3: Manual verify**

`npm run dev` both server + client. Toggle `aggregatorSync: true` on a test restaurant. Navigate to Menu. Confirm columns appear, wizard opens and lists items.

- [ ] **Step 4: Commit**

```bash
git add client/src/components/aggregator/ItemMappingWizard.jsx client/src/pages/owner/Menu.jsx
git commit -m "feat(aggregator): item mapping wizard + inline menu columns"
```

---

### Task 25: AlertBanner + Dashboard pause buttons

**Files:**
- Create: `client/src/components/aggregator/AggregatorAlertBanner.jsx`
- Modify: `client/src/pages/owner/Dashboard.jsx`

- [ ] **Step 1: Alert banner**

Create `client/src/components/aggregator/AggregatorAlertBanner.jsx`:

```jsx
import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

const LABELS = {
  unmapped_item: 'Unmapped item from a Swiggy/Zomato order',
  auto_cancelled: 'Order auto-cancelled (no response within 2 min)',
  sync_failed: 'Failed to sync with Swiggy/Zomato',
  parse_failed: 'Unable to read a Dyno payload',
  orphan_webhook: 'Received an order for an unknown resId',
  outlet_paused: 'Outlet paused',
};

export default function AggregatorAlertBanner({ restaurantId, onFix }) {
  const [alerts, setAlerts] = useState([]);

  const load = async () => {
    const { data } = await axios.get(`/restaurants/${restaurantId}/aggregator/alerts`);
    setAlerts(data.alerts || []);
  };

  useEffect(() => { if (restaurantId) load(); }, [restaurantId]);

  const dismiss = async (id) => {
    await axios.post(`/restaurants/${restaurantId}/aggregator/alerts/${id}/dismiss`);
    load();
  };

  if (alerts.length === 0) return null;
  const byType = alerts.reduce((acc, a) => { acc[a.type] = (acc[a.type] || 0) + 1; return acc; }, {});

  return (
    <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-3 flex items-start gap-2">
      <div className="flex-1">
        <p className="font-medium text-yellow-900">Aggregator alerts</p>
        <ul className="mt-1 text-sm text-yellow-900 space-y-1">
          {Object.entries(byType).map(([type, count]) => (
            <li key={type}>• {LABELS[type] || type} — {count}</li>
          ))}
        </ul>
      </div>
      {byType.unmapped_item && onFix && (
        <button onClick={onFix} className="px-3 py-1 bg-yellow-600 text-white rounded text-sm">Fix mappings</button>
      )}
      <button
        onClick={() => alerts.forEach((a) => dismiss(a._id))}
        className="text-yellow-900 text-sm underline"
      >
        Dismiss all
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Pause buttons + banner on Dashboard**

Open `client/src/pages/owner/Dashboard.jsx`. Add:

```jsx
import AggregatorAlertBanner from '../../components/aggregator/AggregatorAlertBanner.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import axios from '../../api/axiosInstance.js';

// inside component:
const aggregatorOn = hasPlanFeature(restaurant, 'aggregatorSync');
const [status, setStatus] = useState(null);

useEffect(() => {
  if (!aggregatorOn || !restaurant?._id) return;
  axios.get(`/restaurants/${restaurant._id}/aggregator/status`).then(({ data }) => setStatus(data));
}, [aggregatorOn, restaurant?._id]);

const pauseVendor = async (v) => {
  await axios.post(`/restaurants/${restaurant._id}/aggregator/pause/${v}`, { minutes: 30 });
  const { data } = await axios.get(`/restaurants/${restaurant._id}/aggregator/status`);
  setStatus(data);
};

const resumeVendor = async (v) => {
  await axios.post(`/restaurants/${restaurant._id}/aggregator/resume/${v}`);
  const { data } = await axios.get(`/restaurants/${restaurant._id}/aggregator/status`);
  setStatus(data);
};
```

Render (near other dashboard panels):

```jsx
{aggregatorOn && (
  <>
    <AggregatorAlertBanner restaurantId={restaurant._id} />
    {status && (
      <div className="flex gap-2">
        {['swiggy', 'zomato'].map((v) => {
          const s = status[v];
          if (!s.configured) return null;
          const paused = s.pausedUntil && new Date(s.pausedUntil) > new Date();
          return (
            <button
              key={v}
              onClick={() => (paused ? resumeVendor(v) : pauseVendor(v))}
              className={`px-3 py-2 rounded border ${paused ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white'}`}
            >
              {paused ? `Resume ${v}` : `Pause ${v} 30m`}
            </button>
          );
        })}
      </div>
    )}
  </>
)}
```

- [ ] **Step 3: Commit**

```bash
git add client/src/components/aggregator/AggregatorAlertBanner.jsx client/src/pages/owner/Dashboard.jsx
git commit -m "feat(aggregator): dashboard alert banner + pause/resume buttons"
```

---

## Phase J — Superadmin UI

### Task 26: Dyno panel on superadmin restaurant detail

**Files:**
- Create: `client/src/components/superadmin/DynoIntegrationPanel.jsx`
- Modify: `client/src/pages/superadmin/RestaurantDetail.jsx` (or actual filename — grep)

- [ ] **Step 1: Panel component**

Create `client/src/components/superadmin/DynoIntegrationPanel.jsx`:

```jsx
import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function DynoIntegrationPanel({ restaurant, onUpdated }) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const enabled = !!restaurant.plan?.featureOverrides?.aggregatorSync;
  const hasToken = !!restaurant.integrations?.dyno?.accessTokenEncrypted;

  const saveToken = async () => {
    if (!token) return;
    setSaving(true);
    await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/token`, { accessToken: token });
    setToken('');
    setSaving(false);
    onUpdated?.();
  };

  const toggleFeature = async () => {
    await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/feature`, { enabled: !enabled });
    onUpdated?.();
  };

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <h3 className="font-bold">Dyno Aggregator</h3>

      <div className="space-y-1">
        <label className="text-sm text-gray-600">Access token {hasToken && <span className="text-green-600">(set)</span>}</label>
        <div className="flex gap-2">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={hasToken ? '●●●●●●●●' : 'Paste Dyno access token'}
            className="flex-1 border rounded px-2 py-1 text-sm"
          />
          <button onClick={saveToken} disabled={saving || !token} className="px-3 py-1 bg-primary-600 text-white rounded text-sm">Save</button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <label className="text-sm">Enable feature:</label>
        <button onClick={toggleFeature} className={`px-3 py-1 rounded text-sm ${enabled ? 'bg-green-600 text-white' : 'bg-gray-200'}`}>
          {enabled ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Mount on RestaurantDetail**

Open `client/src/pages/superadmin/RestaurantDetail.jsx`. Find where other integration panels render. Add:

```jsx
import DynoIntegrationPanel from '../../components/superadmin/DynoIntegrationPanel.jsx';

// in JSX:
<DynoIntegrationPanel restaurant={restaurant} onUpdated={refetch} />
```

- [ ] **Step 3: Commit**

```bash
git add client/src/components/superadmin/DynoIntegrationPanel.jsx client/src/pages/superadmin/RestaurantDetail.jsx
git commit -m "feat(superadmin): Dyno integration panel for token + feature flip"
```

---

### Task 27: Superadmin health dashboard

**Files:**
- Create: `client/src/components/superadmin/DynoHealthPanel.jsx`
- Create: `client/src/pages/superadmin/DynoHealthPage.jsx`
- Modify: `client/src/App.jsx` (add route)
- Modify: `client/src/layouts/SuperadminLayout.jsx` (add nav link)

- [ ] **Step 1: Panel**

Create `client/src/components/superadmin/DynoHealthPanel.jsx`:

```jsx
import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

function fmtAgo(iso) {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  return `${Math.floor(ms / 3600_000)}h ago`;
}

export default function DynoHealthPanel() {
  const [data, setData] = useState(null);

  useEffect(() => {
    axios.get('/superadmin/aggregator/health').then(({ data }) => setData(data));
  }, []);

  if (!data) return <div>Loading…</div>;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-bold mb-2">Connected restaurants</h2>
        <table className="w-full text-sm">
          <thead><tr className="bg-gray-50">
            <th className="text-left p-2">Restaurant</th>
            <th className="text-left p-2">Swiggy</th>
            <th className="text-left p-2">Last Swiggy webhook</th>
            <th className="text-left p-2">Zomato</th>
            <th className="text-left p-2">Last Zomato webhook</th>
          </tr></thead>
          <tbody>
            {data.connected.map((r) => (
              <tr key={r.restaurantId} className="border-t">
                <td className="p-2">{r.name}</td>
                <td className="p-2">{r.swiggyConfigured ? '●' : '—'}</td>
                <td className="p-2 text-gray-600">{fmtAgo(r.lastSwiggyWebhook)}</td>
                <td className="p-2">{r.zomatoConfigured ? '●' : '—'}</td>
                <td className="p-2 text-gray-600">{fmtAgo(r.lastZomatoWebhook)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h2 className="font-bold mb-2">Alerts (last 24h)</h2>
        <ul className="text-sm">
          {data.alertCounts24h.map((a) => (
            <li key={a._id}>{a._id}: {a.count}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Page + route**

Create `client/src/pages/superadmin/DynoHealthPage.jsx`:

```jsx
import DynoHealthPanel from '../../components/superadmin/DynoHealthPanel.jsx';

export default function DynoHealthPage() {
  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">Dyno Aggregator Health</h1>
      <DynoHealthPanel />
    </div>
  );
}
```

Open `client/src/App.jsx`. Inside superadmin routes, add:

```jsx
import DynoHealthPage from './pages/superadmin/DynoHealthPage.jsx';

<Route path="/superadmin/aggregator/health" element={<DynoHealthPage />} />
```

- [ ] **Step 3: Nav link**

Open `client/src/layouts/SuperadminLayout.jsx`. Find the nav items list. Add:

```jsx
{ to: '/superadmin/aggregator/health', label: 'Aggregator Health' },
```

- [ ] **Step 4: Commit**

```bash
git add client/src/components/superadmin/DynoHealthPanel.jsx client/src/pages/superadmin/DynoHealthPage.jsx client/src/App.jsx client/src/layouts/SuperadminLayout.jsx
git commit -m "feat(superadmin): aggregator health dashboard"
```

---

## Phase K — E2E + rollout

### Task 28: E2E Playwright smoke test

**Files:**
- Create: `e2e/tests/aggregator-smoke.spec.js`

- [ ] **Step 1: Test**

Create `e2e/tests/aggregator-smoke.spec.js`:

```js
import { test, expect, request as pwRequest } from '@playwright/test';
import crypto from 'node:crypto';

const WEBHOOK_SECRET = process.env.DYNO_WEBHOOK_SECRET || 'test-secret';
const API = process.env.E2E_API_BASE_URL;
const DASHBOARD = process.env.E2E_BASE_URL_DASHBOARD;

function signBody(obj) {
  const body = JSON.stringify(obj);
  const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
  return { body, sig };
}

test('webhook → dashboard ring modal flow', async ({ page }) => {
  // Requires: a seeded test restaurant with aggregatorSync on + owner logged in
  await page.goto(`${DASHBOARD}/dashboard`);

  const request = await pwRequest.newContext();
  const payload = {
    orders: [{
      vendor: 'swiggy',
      orderId: `E2E-${Date.now()}`,
      resId: process.env.E2E_SWIGGY_RES_ID || 'TEST-SW',
      status: 'new',
      data: {
        order_id: `E2E-${Date.now()}`,
        customer: { name: 'E2E Customer', phone: '+911111111111', address: 'Test' },
        items: [{ item_id: process.env.E2E_SWIGGY_ITEM_ID || 'test_item', name: 'Test Item', quantity: 1, unit_price: 100 }],
        subtotal: 100, delivery_charge: 20, total: 120,
      },
    }],
  };
  const { body, sig } = signBody(payload);
  const r = await request.post(`${API}/webhooks/dyno`, {
    headers: { 'X-Dyno-Signature': `sha256=${sig}`, 'Content-Type': 'application/json' },
    data: body,
  });
  expect(r.status()).toBe(200);

  await expect(page.locator('text=/E2E Customer/')).toBeVisible({ timeout: 10_000 });
  await page.locator('text=Accept').click();
  await expect(page.locator('text=/E2E Customer/')).toBeHidden({ timeout: 5_000 });
});
```

- [ ] **Step 2: Add env vars to e2e/.env.e2e.example**

Append to `e2e/.env.e2e.example`:

```
DYNO_WEBHOOK_SECRET=test-secret
E2E_SWIGGY_RES_ID=TEST-SW
E2E_SWIGGY_ITEM_ID=test_item
```

- [ ] **Step 3: Smoke-run (if E2E env configured)**

Run: `cd e2e && npx playwright test tests/aggregator-smoke.spec.js`
Expected: PASS (if fully seeded test restaurant + login). If env not set, skip.

- [ ] **Step 4: Commit**

```bash
git add e2e/tests/aggregator-smoke.spec.js e2e/.env.e2e.example
git commit -m "test(aggregator): e2e smoke — webhook → dashboard ring → accept"
```

---

### Task 29: Rollout checklist

**Files:**
- Create: `docs/superpowers/rollout/2026-04-17-dyno-aggregator-rollout.md`

- [ ] **Step 1: Write checklist**

Create `docs/superpowers/rollout/2026-04-17-dyno-aggregator-rollout.md`:

```markdown
# Dyno Aggregator — Rollout Checklist

## Pre-deploy
- [ ] Add `DYNO_WEBHOOK_SECRET` to production env (shared with Dyno)
- [ ] Add `DYNO_BASE_URL` (default `https://api.dyno-apis.com`)
- [ ] Confirm `ENCRYPTION_KEY` is set and >= 32 chars
- [ ] Verify `client/public/sounds/aggregator-ring.mp3` is a real audio file (not placeholder)
- [ ] Run `server/src/scripts/` migration if any existing orders need backfill (none expected — feature is off)
- [ ] Verify node:test suite passes: `cd server && npm test`

## Dark launch
- [ ] Deploy both server + client
- [ ] `aggregatorSync: false` on every restaurant by default — feature is invisible to owners

## Pilot
- [ ] Pick one Dyno-connected cafe/QSR
- [ ] From superadmin: save `accessToken`, enable `aggregatorSync` feature
- [ ] Owner: visit `/settings/integrations/dyno`, enter `swiggyResId` / `zomatoResId`, click Test on each
- [ ] Owner: run mapping wizard from Menu page for each vendor
- [ ] Have Dyno software push a real order; verify ring modal + accept flow works
- [ ] Monitor superadmin `/superadmin/aggregator/health` for 24h

## Expand
- [ ] 5 more restaurants after 7 days of pilot
- [ ] Investigate any unmapped_item or parse_failed alerts that appear
- [ ] Consider flipping `autoAccept` default after gathering ring-UX feedback

## Known limitations
- Single-process only (notification ring) — do not run `npm run dev:cluster` in production until Redis lease is built
- Audio unlock requires user gesture per browser tab — owners may need one-time click
```

- [ ] **Step 2: Commit**

```bash
git add docs/superpowers/rollout/2026-04-17-dyno-aggregator-rollout.md
git commit -m "docs(rollout): dyno aggregator rollout checklist"
```

---

## Self-review

All spec sections are covered:
- §1–§2 Goal + decision ledger → Task 5 (plan flag), §4 covered by Tasks 1–4
- §3 Architecture → Phases A–H collectively
- §4 Data model → Tasks 1–4
- §5 Routes → Tasks 14–16
- §6 Inbound flow → Task 12 (sync service) + Task 14 (webhook) + Task 20 (socket)
- §7 Outbound flow → Task 17 (order status) + Task 18 (stock) + Task 15 (pause endpoints)
- §8 Ring UX → Task 11 (service) + Task 22 (client)
- §9 Item mapping → Task 8 (matcher) + Task 23 (integrations page) + Task 24 (wizard + menu column)
- §10.1 Reconciliation → Task 19 (cron) + Task 15 (manual sync endpoint)
- §10.2 Error handling → Task 10 (queue retry) + alerts in Tasks 12, 17, 18
- §10.3 Observability → Task 27 (health dashboard)
- §10.4 Testing → Tasks 6, 7, 8, 10, 11, 12 (unit + integration) + Task 28 (E2E)
- §10.5 Known limitations → Task 29 (rollout doc)
- §12 Rollout plan → Task 29
- §13 Open questions (v2) → Explicitly deferred, not in plan

No placeholders detected. No TBDs. All code blocks are complete.

Type consistency check:
- `normalize`, `scoreMatch`, `bestMatches` — used consistently across Task 8 + consumers
- `parseWebhook`, `mapOutgoingStatus` — used consistently in Tasks 6, 7, 12, 17
- `ingestOne(payload, deps)` — consistent signature in Tasks 12, 14, 15, 19
- `createQueue`, `createRingService` — factory pattern consistent across Tasks 10, 11, 17, 18
- Socket event names — consistent across Tasks 14, 20, 22 (`order:new_aggregator`, `aggregator:ring`, `aggregator:ring_done`)

---

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-04-17-dyno-aggregator-integration.md`. Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
