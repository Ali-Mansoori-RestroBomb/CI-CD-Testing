# Fast POS Delivery Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let counter staff punch a phone-in delivery order in Fast POS — address/pincode/phone capture + an advisory, overridable delivery fee — with no rider assignment (that stays a later Orders-page step).

**Architecture:** Extend the existing `createManualOrder` controller to accept `orderType: 'delivery'` (routed through the standalone counter path, no TableSession), and add a third "Delivery" mode to the Fast POS page (`QsrPosPage.jsx`) with a compact delivery form and a `check-delivery`-driven fee.

**Tech Stack:** Node/Express (ESM), Mongoose, `node:test` + `mongodb-memory-server` + `supertest`; React + Vite + Tailwind (owner dashboard).

## Global Constraints

- ESM only (`import`/`export`); server is `"type": "module"`.
- Server tests on this Mac require `MONGOMS_ARCH=arm64` (Apple Silicon under Rosetta).
- Client cannot `vite build` on this Mac — verify JSX with esbuild `transformSync` instead.
- Real inline SVG icons only, never emoji characters.
- Money: `deliveryCharge` is a distinct field (not part of `charges[]`); it adds to `total`.
- Delivery is a Growth+ plan feature (`hasPlanFeature(restaurant, 'delivery')`) AND requires `settings.deliveryEnabled === true || segment === 'cloud_kitchen'`.
- `createManualOrder` returns HTTP **201** with the order JSON (`res.body._id`) on success.
- All needed imports already exist in `order.controller.js`: `validateDeliverability` (line 16), `isValidPhone` (25), `hasPlanFeature` (32). Do not re-import.

---

### Task 1: Server — `createManualOrder` accepts `orderType: 'delivery'`

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`, lines ~735–1072)
- Test: `server/src/controllers/createManualOrder.delivery.test.js` (create)

**Interfaces:**
- Consumes: `createManualOrder(req, res, next)` — Express controller, `req.user = { id, role, restaurantId }`, `req.body` includes `items[]`, `orderType`.
- Produces: delivery-order acceptance. New `req.body` fields consumed:
  - `delivery: { address: string, landmark?: string, pinCode: string(6), phone?: string }`
  - `deliveryCharge?: number` (staff-confirmed fee; trusted when a finite `>= 0` number)
  - `orderType: 'delivery'`
  On success persists `Order` with `orderType:'delivery'`, `source:'direct'` (model default), `delivery{}` sub-doc, `deliveryCharge` added to `total`, no `TableSession`, `riderId` unset.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/createManualOrder.delivery.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder delivery mode', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order, TableSession;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      createManualOrder
    );
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}),
      MenuItem.deleteMany({}), Order.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  async function seed({ tier = 'growth', deliveryEnabled = true, segment = 'cafe' } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Delivery Test Cafe',
      slug: 'deliv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      segment,
      owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier, isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata', deliveryEnabled, deliveryFee: 30 },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id, name: 'Chai', price: 50, isAvailable: true, category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  const validDelivery = { address: '12 Main St', landmark: 'near park', pinCode: '400001', phone: '9876543210' };

  test('creates a delivery order: orderType/delivery block/no session, staff fee added to total', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.orderType, 'delivery');
    assert.equal(o.source, 'direct');
    assert.equal(o.deliveryCharge, 40, 'staff-confirmed fee trusted');
    assert.equal(o.total, 90, 'subtotal 50 + deliveryCharge 40');
    assert.equal(o.delivery.address, '12 Main St');
    assert.equal(o.delivery.pinCode, '400001');
    assert.equal(o.delivery.riderId, undefined, 'no rider assigned at punch');
    const sessions = await TableSession.countDocuments({ restaurantId: restaurant._id });
    assert.equal(sessions, 0, 'delivery order must not create a TableSession');
  });

  test('missing/invalid deliveryCharge falls back to computed deliverability fee', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    // No location set on restaurant → validateDeliverability Phase-1 fallback returns the default deliveryFee (30).
    assert.equal(o.deliveryCharge, 30, 'computed fallback fee = settings.deliveryFee');
    assert.equal(o.total, 80, 'subtotal 50 + computed 30');
  });

  test('403 when plan lacks the delivery feature', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed({ tier: 'starter' });
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });
    assert.equal(res.status, 403, `expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
  });

  test('403 when delivery is not enabled and segment is not cloud_kitchen', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed({ deliveryEnabled: false, segment: 'cafe' });
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });
    assert.equal(res.status, 403, `expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
  });

  test('400 on missing address / bad pincode', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const base = { orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], deliveryCharge: 40 };
    const noAddr = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, delivery: { ...validDelivery, address: '' } });
    assert.equal(noAddr.status, 400, `address: expected 400, got ${noAddr.status}`);
    const badPin = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, delivery: { ...validDelivery, pinCode: '12' } });
    assert.equal(badPin.status, 400, `pincode: expected 400, got ${badPin.status}`);
  });

  test('regression: counter order still works (no delivery block)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'counter', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }] });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.orderType, 'counter');
    assert.equal(o.deliveryCharge, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.delivery.test.js`
Expected: FAIL — delivery orders currently create a `dine_in`/`counter` order, `deliveryCharge` stays 0, no `delivery{}` block, and the gate/validation returns 201 instead of 403/400. (The regression test should PASS already.)

- [ ] **Step 3a: Add delivery inputs to the destructure**

In `server/src/controllers/order.controller.js`, the block at ~line 735:

```javascript
    const {
      tableId,
      items,
      orderType: orderTypeBody,
      isTakeaway: isTakeawayBody,
      customerName,
      customerPhone,
      delivery: deliveryBody,
      deliveryCharge: deliveryChargeBody,
    } = req.body;
```

- [ ] **Step 3b: Define `isDelivery` and route it through the standalone table branch**

At ~line 818, alongside `isCounter`:

```javascript
    const isDelivery = orderTypeBody === 'delivery';
    const isCounter = orderTypeBody === 'counter' || isInternalPunch;
    let table;
    if (isCounter || isDelivery) {
      table = await Table.findOne({ restaurantId, tableType: 'counter', isActive: true });
      if (!table) {
        table = await Table.create({ restaurantId, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', isActive: true, qrToken: `counter_${restaurantId}_${Date.now()}` });
      }
    } else {
```

(Only the `const isDelivery` line is new and the `if (isCounter)` condition becomes `if (isCounter || isDelivery)`. The rest of the branch is unchanged.)

- [ ] **Step 3c: Skip TableSession for delivery**

At ~line 976, change the session guard:

```javascript
    let session = null;
    if (!isCounter && !isDelivery) {
```

- [ ] **Step 3d: Widen the restaurant select to include `location` and `segment`**

At ~line 974:

```javascript
    const restaurant = await Restaurant.findById(restaurantId).select('settings name legalName address addressLine2 city state stateCode pincode gstin flags plan location segment').lean();
```

- [ ] **Step 3e: Add the delivery gate + validation + fee block**

Immediately AFTER the session branch closes (after the `}` that ends the `if (!isCounter && !isDelivery)` block, ~line 993) and BEFORE `const estimatedTime = ...`:

```javascript
    let deliveryFee = 0;
    let deliveryPayload;
    if (isDelivery) {
      const deliveryOn = restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen';
      if (!deliveryOn || !hasPlanFeature(restaurant, 'delivery')) {
        return res.status(403).json({ error: 'Delivery is not available on this plan.' });
      }
      const addr = deliveryBody?.address ? String(deliveryBody.address).trim() : '';
      const pin = deliveryBody?.pinCode ? String(deliveryBody.pinCode).trim() : '';
      if (!addr) return res.status(400).json({ error: 'Delivery address is required.' });
      if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'A valid 6-digit pincode is required.' });
      if (deliveryBody?.phone && !isValidPhone(deliveryBody.phone)) {
        return res.status(400).json({ error: 'Enter a valid 10-digit delivery phone.' });
      }
      const provided = Number(deliveryChargeBody);
      if (Number.isFinite(provided) && provided >= 0) {
        deliveryFee = Math.round(provided * 100) / 100;
      } else {
        const dv = await validateDeliverability(restaurant, pin, null);
        deliveryFee = dv.totalDeliveryFee || 0;
      }
      deliveryPayload = {
        address: addr,
        landmark: deliveryBody?.landmark ? String(deliveryBody.landmark).trim() : undefined,
        pinCode: pin,
        phone: deliveryBody?.phone ? String(deliveryBody.phone).trim() : undefined,
      };
    }
```

- [ ] **Step 3f: Auto-charges use the delivery bucket**

At ~line 999:

```javascript
    const orderTypeForCharge = isDelivery ? 'delivery' : (isCounter ? 'takeaway' : 'dine_in');
```

- [ ] **Step 3g: Add the delivery fee into the final total**

At ~line 1040:

```javascript
    const finalTotal = Math.max(0, roundedTotal - offerDiscountAmount) + deliveryFee;
```

- [ ] **Step 3h: Set delivery fields on the order document**

In the `orderData` object (~lines 1044–1054), change these three fields and add the `delivery` sub-doc:

```javascript
      orderType: isDelivery ? 'delivery' : (isCounter ? 'counter' : 'dine_in'),
      tableId: table._id,
      tableNumber: table.tableNumber,
      sessionId: session?._id || undefined,
      tableType: (isCounter || isDelivery) ? 'counter' : table.tableType || 'dine_in',
      isTakeaway: isCounter ? Boolean(isTakeawayBody) : false,
      customerName: customerName ? String(customerName).trim().slice(0, 100) : undefined,
      customerPhone: customerPhone ? String(customerPhone).trim().slice(0, 20) : undefined,
      items: orderItems,
      subtotal,
      deliveryCharge: deliveryFee,
      ...(deliveryPayload ? { delivery: deliveryPayload } : {}),
      total: finalTotal,
```

(Everything else in `orderData` is unchanged. The token-number block at ~1069 stays gated on `isCounter` only — delivery orders intentionally get no counter token and use their `orderNumber`.)

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.delivery.test.js`
Expected: PASS (6/6).

- [ ] **Step 5: Run the sibling manual-order tests to confirm no regression**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.charges.test.js src/controllers/createManualOrder.billing.test.js src/controllers/createManualOrder.noToken.test.js`
Expected: PASS (existing counter/dine-in behavior unchanged).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/controllers/order.controller.js server/src/controllers/createManualOrder.delivery.test.js
git commit -m "feat(pos): createManualOrder accepts delivery orders (fee + delivery block, no rider)"
```

---

### Task 2: Client — Fast POS Delivery mode

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx`

**Interfaces:**
- Consumes (Task 1): `POST /restaurants/:id/orders/manual` accepting `{ orderType:'delivery', delivery:{address,landmark,pinCode,phone}, deliveryCharge }`.
- Consumes (existing): `POST /public/restaurants/:id/check-delivery` `{ pinCode }` → `{ deliverable, totalDeliveryFee, estimatedMinutes, message }`. Uses the same `axios` instance already imported in this file (baseURL `/api/v1`).
- Produces: user-facing three-mode Fast POS (Spot · Takeaway · Delivery).

- [ ] **Step 1: Add delivery state + availability flag**

Near the other `useState` hooks (~line 32–40), add:

```javascript
  const deliveryAvailable = (restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen') && hasPlanFeature(restaurant, 'delivery');
  const [delivery, setDelivery] = useState({ address: '', landmark: '', pinCode: '', phone: '' });
  const [deliveryFee, setDeliveryFee] = useState('');
  const [deliveryEta, setDeliveryEta] = useState(null);
  const [deliveryNote, setDeliveryNote] = useState('');
  const [checkingDelivery, setCheckingDelivery] = useState(false);
```

(`hasPlanFeature` is already imported in this file — it's used for the `fastPos` layout tab.)

- [ ] **Step 2: Add the pincode → check-delivery lookup**

Add this callback near `placeOrder` (~line 197):

```javascript
  const checkDeliveryFee = useCallback(async () => {
    const pin = delivery.pinCode.trim();
    if (!/^\d{6}$/.test(pin)) return;
    setCheckingDelivery(true);
    setDeliveryNote('');
    try {
      const { data } = await axios.post(`/public/restaurants/${restaurantId}/check-delivery`, { pinCode: pin });
      setDeliveryFee(String(data.totalDeliveryFee ?? 0));
      setDeliveryEta(data.estimatedMinutes ?? null);
      if (data.deliverable === false) setDeliveryNote(data.message || 'Outside delivery area — set a manual fee.');
    } catch {
      setDeliveryNote('Could not fetch fee — enter a manual delivery fee.');
    } finally {
      setCheckingDelivery(false);
    }
  }, [delivery.pinCode, restaurantId]);
```

- [ ] **Step 3: Add the Delivery mode button (cafe branch)**

In the `isCafe` toggle row (after the Takeaway button, ~line 309), add — rendered only when available:

```javascript
            {deliveryAvailable && (
              <button
                onClick={() => { setOrderMode('delivery'); setSelectedTableId(''); }}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${orderMode === 'delivery' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                Delivery
              </button>
            )}
```

- [ ] **Step 4: Add the Delivery mode button (non-cafe branch)**

In the non-cafe toggle row (after the Takeaway button, ~line 364), add:

```javascript
          {deliveryAvailable && (
            <button
              onClick={() => { setOrderMode('delivery'); setIsTakeaway(false); }}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${orderMode === 'delivery' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'}`}
            >
              Delivery
            </button>
          )}
```

(Non-cafe currently drives `isTakeaway`; the Delivery button additionally sets `orderMode='delivery'`, which `placeOrder` checks first. When the user clicks "Eat Here"/"Takeaway", also reset the mode — see Step 6.)

- [ ] **Step 5: Render the delivery form**

Immediately after the cafe `</>` fragment / before `<B2BInvoiceFields ... />` (~line 367), add a form shown for either segment when in delivery mode:

```javascript
      {orderMode === 'delivery' && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
          <input type="text" placeholder="Delivery address" value={delivery.address}
            onChange={(e) => setDelivery((d) => ({ ...d, address: e.target.value }))}
            className="w-full rounded-lg border px-3 py-2 text-sm" />
          <input type="text" placeholder="Landmark (optional)" value={delivery.landmark}
            onChange={(e) => setDelivery((d) => ({ ...d, landmark: e.target.value }))}
            className="w-full rounded-lg border px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <input type="tel" inputMode="numeric" placeholder="Pincode" value={delivery.pinCode}
              onChange={(e) => setDelivery((d) => ({ ...d, pinCode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
              onBlur={checkDeliveryFee}
              className="w-28 rounded-lg border px-3 py-2 text-sm" />
            <input type="tel" inputMode="tel" placeholder="Phone" value={delivery.phone}
              onChange={(e) => setDelivery((d) => ({ ...d, phone: e.target.value }))}
              className="flex-1 rounded-lg border px-3 py-2 text-sm" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">Delivery fee ₹</span>
            <input type="number" min="0" placeholder="0" value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              className="w-24 rounded-lg border px-3 py-2 text-sm" />
            {checkingDelivery && <span className="text-xs text-gray-400">checking…</span>}
            {deliveryEta != null && <span className="text-xs text-gray-500">~{deliveryEta} min</span>}
          </div>
          {deliveryNote && <p className="text-xs text-amber-600">{deliveryNote}</p>}
        </div>
      )}
```

- [ ] **Step 6: Reset mode on the other toggles + build the delivery payload in `placeOrder`**

6a. In the non-cafe toggle handlers (Step 4 area), make "Eat Here" and "Takeaway" also clear delivery mode:

```javascript
          <button onClick={() => { setOrderMode('spot'); setIsTakeaway(false); }} ... >Eat Here</button>
          <button onClick={() => { setOrderMode('spot'); setIsTakeaway(true); }} ... >Takeaway</button>
```

(In cafe, the Spot/Takeaway buttons already call `setOrderMode('spot')` / `setOrderMode('takeaway')`, which leaves delivery mode.)

6b. In `placeOrder` (~line 134), add a delivery branch at the top of the payload build. Replace the `const payload = {...}; if (cafeSpotMode) {...} else {...}` block so delivery is handled first:

```javascript
    const isDeliveryMode = orderMode === 'delivery';
    if (isDeliveryMode) {
      if (!delivery.address.trim()) { alert('Enter a delivery address'); return; }
      if (!/^\d{6}$/.test(delivery.pinCode.trim())) { alert('Enter a valid 6-digit pincode'); return; }
      if (delivery.phone.trim() && !isValidPhone(delivery.phone)) { alert('Enter a valid 10-digit phone'); return; }
    }
    setPlacing(true);
    try {
      const payload = {
        customerName: captureCustomer ? (customerName.trim() || undefined) : undefined,
        customerPhone: captureCustomer ? (customerPhone.trim() || undefined) : (isDeliveryMode ? delivery.phone.trim() || undefined : undefined),
        items: cart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity, variantKey: c.variantKey, price: c.price })),
        billing: billing.isB2B ? { gstin: billing.gstin, legalName: billing.legalName, isB2B: true } : undefined,
      };
      if (isDeliveryMode) {
        payload.orderType = 'delivery';
        payload.delivery = {
          address: delivery.address.trim(),
          landmark: delivery.landmark.trim() || undefined,
          pinCode: delivery.pinCode.trim(),
          phone: delivery.phone.trim() || undefined,
        };
        const fee = Number(deliveryFee);
        if (Number.isFinite(fee) && fee >= 0) payload.deliveryCharge = fee;
      } else if (cafeSpotMode) {
        payload.tableId = selectedTableId;
      } else {
        payload.orderType = 'counter';
        payload.isTakeaway = isCafe ? true : isTakeaway;
      }
```

(Keep the rest of the `try` body — the `axios.post`, token flash, and resets — unchanged, but add the delivery resets in Step 6c. Note `cafeSpotMode` at line 137 stays `isCafe && orderMode === 'spot'`, which is already false in delivery mode.)

6c. In the success reset block (~line 183–189), also clear the delivery form:

```javascript
      setDelivery({ address: '', landmark: '', pinCode: '', phone: '' });
      setDeliveryFee(''); setDeliveryEta(null); setDeliveryNote('');
```

6d. Add the new deps to the `placeOrder` `useCallback` dependency array (~line 197):

```javascript
  }, [placing, cart, restaurantId, isTakeaway, customerName, customerPhone, captureCustomer, isCafe, orderMode, selectedTableId, tables, labels, fetchTables, billing, delivery, deliveryFee]);
```

- [ ] **Step 7: Confirm `isValidPhone` is available in this file**

Run: `grep -n "isValidPhone" client/src/pages/owner/QsrPosPage.jsx`
Expected: an existing `import { ... isValidPhone ... }` line (it's already used in `placeOrder`). If missing, add it to the existing phone-utils import.

- [ ] **Step 8: esbuild-verify the JSX parses**

Run:
```bash
cd client && node -e 'require("esbuild").transformSync(require("fs").readFileSync("src/pages/owner/QsrPosPage.jsx","utf8"),{loader:"jsx"}); console.log("parses ✓")'
```
Expected: `parses ✓`

- [ ] **Step 9: Manual browser check (dev server on :5173)**

- Open Fast POS for a delivery-enabled Growth+ outlet → the third **Delivery** button appears.
- Select Delivery → the form shows; type a 6-digit pincode → fee/ETA populate (editable).
- Add an item, punch → order is created; confirm on the Orders page it shows as a **delivery** order with the address and the fee in the total, and **no rider** assigned.
- Switch back to Spot/Takeaway → delivery form disappears; a normal counter/dine-in punch still works.
- For a non-delivery outlet (or Starter plan), the Delivery button is **absent**.

- [ ] **Step 10: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add client/src/pages/owner/QsrPosPage.jsx
git commit -m "feat(pos): Fast POS Delivery mode — address/pincode/phone + advisory fee"
```

---

## Self-Review

**Spec coverage:**
- Address/phone capture in cart → Task 2 Steps 1,5. ✓
- Reuse DeliverySection field shape (address/landmark/pincode/phone) → Task 2 Step 5 (mirrored, not imported — cross-app). ✓
- Deliverability + fee via check-delivery, staff override → Task 2 Steps 2,5; Task 1 Step 3e (trust staff fee else compute). ✓
- No rider assignment → Task 1 Step 3h (`riderId` unset). ✓
- Gating (deliveryEnabled/cloud_kitchen + `delivery` plan feature) → Task 1 Step 3e (server), Task 2 Step 1 (client). ✓
- Advisory not blocking → Task 1 never rejects on `deliverable:false`; Task 2 shows a note only. ✓
- No TableSession → Task 1 Steps 3b/3c + test assertion. ✓
- No migration/env → nothing added. ✓

**Placeholder scan:** none — every step has concrete code/commands.

**Type consistency:** `deliveryBody`/`deliveryChargeBody` (server destructure) match the client payload keys `delivery`/`deliveryCharge`. `delivery{}` fields `address/landmark/pinCode/phone` consistent across client payload, server validation, `deliveryPayload`, and tests. `deliveryFee` (server number) ↔ `deliveryCharge` order field. check-delivery response keys `totalDeliveryFee`/`estimatedMinutes` match the controller at `public.controller.js:2649-2655`.
