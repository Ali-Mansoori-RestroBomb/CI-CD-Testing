# Loyalty Program (Points, MVP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers earn points on paid orders and redeem them for a discount at settle (staff-applied, by phone), with owner config + balance/history UI — all default-off so existing restaurants are unaffected.

**Architecture:** A `loyalty.service` holds all logic (resolve customer, idempotent earn, validate/commit redeem, adjust) against `Customer.loyaltyPoints` + an append-only `LoyaltyTransaction` ledger. Earn fires after payment is recorded in the three settle paths (`markBillDone`, `settleCounterOrder`, `createManualOrder` pay-&-punch); redeem is an optional `loyaltyRedeemPoints` on those endpoints that becomes the bill's manual discount + deducts points. Owner config lives in `settings.loyalty` (gated by the new `loyaltyProgram` plan feature); UI surfaces on the Settings page, the Customers page/drawer, and the SettleSheet.

**Tech Stack:** Node ESM + Mongoose + `node --test` (+ mongodb-memory-server); React + Vite + Tailwind + Vitest (node 22 x64).

## Global Constraints

- **Default-off / default-preserving:** `settings.loyalty.enabled` defaults `false` ⇒ no earn, no redeem, settle byte-identical for every existing restaurant. Gated on the `loyaltyProgram` plan feature (Growth+).
- Earn/redeem are **best-effort around settle** — a loyalty error never blocks taking payment (wrap earn in try/catch; redeem validation errors return 400 BEFORE the order is committed paid).
- Ledger (`LoyaltyTransaction`) is append-only; balance (`Customer.loyaltyPoints`) is `$inc`-mutated alongside each txn. Earn is idempotent per order/session.
- Reuse: `Customer` (phone-keyed, `normalizePhone`), `computeSessionBill` manual-discount slot for redemption, `hasPlanFeature`. Don't duplicate bill math.
- Owner/manager for config + adjust. NO emoji. Server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. Client tests node 22 x64; client tasks end with `npm run build`. Do NOT commit `sdd/` files.

---

## File Structure

- `server/src/models/Customer.js` — `loyaltyPoints` field (Task 1).
- `server/src/models/LoyaltyTransaction.js` — NEW ledger (Task 1).
- `server/src/models/Restaurant.js` — `settings.loyalty` (Task 1).
- `server/src/config/plans.js` — `loyaltyProgram` feature (Task 1).
- `server/src/services/loyalty.service.js` — NEW core logic (Task 2).
- `server/src/controllers/table.controller.js` + `order.controller.js` — earn + redeem wiring (Task 3).
- `server/src/controllers/customer.controller.js` + route — loyalty endpoints (Task 4).
- `client/src/components/owner/LoyaltySettings.jsx` (NEW) + Settings page (Task 5).
- `client/src/pages/owner/CustomersPage.jsx` + `CustomerDetailDrawer.jsx` (Task 6).
- `client/src/pages/owner/spotmap/SettleSheet.jsx` (Task 7).

---

### Task 1: Schema + plan feature

**Files:**
- Modify: `server/src/models/Customer.js` (add `loyaltyPoints`)
- Create: `server/src/models/LoyaltyTransaction.js`
- Modify: `server/src/models/Restaurant.js` (`settings.loyalty`)
- Modify: `server/src/config/plans.js` (`loyaltyProgram`)
- Test: `server/src/models/loyaltyModels.test.js`

**Interfaces:**
- Produces: `Customer.loyaltyPoints` (Number, default 0); `LoyaltyTransaction` collection `{ restaurantId, customerId, type:'earn'|'redeem'|'adjust', points, balanceAfter, orderId?, sessionId?, note?, performedBy?, createdAt }`; `Restaurant.settings.loyalty { enabled, earnPointsPer100, redeemValuePerPoint, minRedeemPoints }`; `hasPlanFeature(restaurant, 'loyaltyProgram')`.

- [ ] **Step 1: Write the failing test** — `loyaltyModels.test.js` (node --test + mongomemory): create a Customer → assert `loyaltyPoints === 0` default; create a Restaurant → assert `settings.loyalty.enabled === false` + the three numeric defaults `0`; create a LoyaltyTransaction `{ restaurantId, customerId, type:'earn', points:5, balanceAfter:5, orderId }` and reload it; assert two `earn` txns with the SAME `orderId` cannot both be created (the partial-unique index throws on the second). (Read `Customer.js`/`Restaurant.js` for required fields.)

- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/loyaltyModels.test.js` — FAIL.

- [ ] **Step 3: Implement.**
  - `Customer.js`: add `loyaltyPoints: { type: Number, default: 0 }`.
  - `LoyaltyTransaction.js`:
    ```js
    import mongoose from 'mongoose';
    const { Schema } = mongoose;
    const LoyaltyTransactionSchema = new Schema({
      restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
      customerId:   { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
      type:         { type: String, enum: ['earn', 'redeem', 'adjust'], required: true },
      points:       { type: Number, required: true },     // signed
      balanceAfter: { type: Number, required: true },
      orderId:      { type: Schema.Types.ObjectId, ref: 'Order' },
      sessionId:    { type: Schema.Types.ObjectId, ref: 'TableSession' },
      note:         { type: String },
      performedBy:  { userId: Schema.Types.ObjectId, name: String, role: String },
    }, { timestamps: true });
    LoyaltyTransactionSchema.index({ restaurantId: 1, customerId: 1, createdAt: -1 });
    LoyaltyTransactionSchema.index({ restaurantId: 1, orderId: 1, type: 1 }, { unique: true, partialFilterExpression: { orderId: { $exists: true }, type: 'earn' } });
    LoyaltyTransactionSchema.index({ restaurantId: 1, sessionId: 1, type: 1 }, { unique: true, partialFilterExpression: { sessionId: { $exists: true }, type: 'earn' } });
    export default mongoose.models.LoyaltyTransaction || mongoose.model('LoyaltyTransaction', LoyaltyTransactionSchema);
    ```
  - `Restaurant.js` `settings`: add `loyalty: { enabled: { type: Boolean, default: false }, earnPointsPer100: { type: Number, default: 0 }, redeemValuePerPoint: { type: Number, default: 0 }, minRedeemPoints: { type: Number, default: 0 } }`.
  - `plans.js`: add `loyaltyProgram: false` to the base/feature list and `loyaltyProgram: true` for the tiers where `repeatCustomer` is true (Growth/Premium/Enterprise — match each `repeatCustomer: true` occurrence). Mirror `repeatCustomer` exactly.

- [ ] **Step 4: Run the test — pass.**
- [ ] **Step 5: Commit** — `feat(loyalty): Customer.loyaltyPoints + LoyaltyTransaction + settings.loyalty + plan feature`

---

### Task 2: `loyalty.service`

**Files:**
- Create: `server/src/services/loyalty.service.js`
- Test: `server/src/services/loyalty.service.test.js`

**Interfaces:**
- Consumes: Task 1 models + `hasPlanFeature`.
- Produces:
  - `resolveCustomer(restaurantId, { customerId, phone, name }) → Customer | null` (find by id, else find-or-create by normalized phone).
  - `creditLoyaltyPoints({ restaurant, customer, amount, orderId?, sessionId?, performedBy? }) → number|null` (idempotent earn; returns points credited or null).
  - `previewRedeem(restaurant, customer, points) → { points, redeemAmount }` (validates; THROWS `err` with `err.status=400` on invalid; NO mutation).
  - `commitRedeem({ restaurant, customer, points, orderId?, sessionId?, performedBy? }) → number` (deducts + logs; returns new balance).
  - `adjustLoyaltyPoints({ restaurantId, customer, points, note, performedBy }) → number` (signed adjust + log; returns new balance).

- [ ] **Step 1: Write the failing test** — `loyalty.service.test.js` (mongomemory): seed a Restaurant (`settings.loyalty.enabled:true, earnPointsPer100:10, redeemValuePerPoint:1, minRedeemPoints:50`, on a plan with `loyaltyProgram`) + a Customer (loyaltyPoints 0).
  - `creditLoyaltyPoints({ restaurant, customer, amount: 250, orderId })` → returns `25` (floor(250/100*10)=25), `customer.loyaltyPoints` becomes 25, one `earn` txn `balanceAfter:25`. Calling again with the SAME `orderId` → returns `null`, balance stays 25 (idempotent).
  - disabled restaurant (`enabled:false`) → returns `null`, no txn.
  - `previewRedeem(restaurant, customerWith100, 100)` → `{ points:100, redeemAmount:100 }`; `previewRedeem(..., 40)` (below min 50) → throws status 400; `previewRedeem(customerWith30, 100)` (not enough) → throws 400.
  - `commitRedeem({ restaurant, customer: customerWith100, points:100, orderId })` → balance 0, one `redeem` txn `points:-100`.
  - `adjustLoyaltyPoints({ restaurantId, customer, points: -10, note:'x', performedBy })` → balance −10 not allowed (throws if would go below 0); `+10` → balance +10, `adjust` txn.

- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/services/loyalty.service.test.js` — FAIL.

- [ ] **Step 3: Implement** `loyalty.service.js`:

```js
import Customer from '../models/Customer.js';
import LoyaltyTransaction from '../models/LoyaltyTransaction.js';
import { hasPlanFeature } from '../config/plans.js';

function enabled(restaurant) {
  return restaurant?.settings?.loyalty?.enabled === true && hasPlanFeature(restaurant, 'loyaltyProgram');
}
const norm = (p) => String(p ?? '').replace(/\D/g, '');

export async function resolveCustomer(restaurantId, { customerId, phone, name } = {}) {
  if (customerId) return Customer.findOne({ _id: customerId, restaurantId });
  const ph = norm(phone);
  if (!ph) return null;
  return Customer.findOneAndUpdate(
    { restaurantId, phone: ph },
    { $setOnInsert: { restaurantId, phone: ph, name: name || '' } },
    { new: true, upsert: true }
  );
}

export async function creditLoyaltyPoints({ restaurant, customer, amount, orderId, sessionId, performedBy }) {
  if (!enabled(restaurant) || !customer || !(Number(amount) > 0)) return null;
  const restaurantId = restaurant._id;
  const dedupe = sessionId ? { sessionId, type: 'earn' } : { orderId, type: 'earn' };
  if (await LoyaltyTransaction.findOne({ restaurantId, ...dedupe }).lean()) return null;
  const rate = Number(restaurant.settings.loyalty.earnPointsPer100) || 0;
  const points = Math.floor((Number(amount) / 100) * rate);
  if (points <= 0) return null;
  const updated = await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: points } }, { new: true });
  try {
    await LoyaltyTransaction.create({ restaurantId, customerId: customer._id, type: 'earn', points, balanceAfter: updated.loyaltyPoints, orderId, sessionId, performedBy });
  } catch (e) {
    // unique-index race: another concurrent earn won — roll back the inc
    if (e?.code === 11000) { await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: -points } }); return null; }
    throw e;
  }
  return points;
}

export function previewRedeem(restaurant, customer, points) {
  const bad = (m) => { const e = new Error(m); e.status = 400; return e; };
  if (!enabled(restaurant)) throw bad('Loyalty not enabled');
  const p = Math.floor(Number(points) || 0);
  const min = Number(restaurant.settings.loyalty.minRedeemPoints) || 0;
  if (p <= 0 || p < min) throw bad(`Minimum ${min} points to redeem`);
  if (!customer || (customer.loyaltyPoints || 0) < p) throw bad('Not enough points');
  const value = Number(restaurant.settings.loyalty.redeemValuePerPoint) || 0;
  return { points: p, redeemAmount: Math.round(p * value) };
}

export async function commitRedeem({ restaurant, customer, points, orderId, sessionId, performedBy }) {
  const p = Math.floor(Number(points) || 0);
  const updated = await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: -p } }, { new: true });
  await LoyaltyTransaction.create({ restaurantId: restaurant._id, customerId: customer._id, type: 'redeem', points: -p, balanceAfter: updated.loyaltyPoints, orderId, sessionId, performedBy, note: 'Loyalty redemption' });
  return updated.loyaltyPoints;
}

export async function adjustLoyaltyPoints({ restaurantId, customer, points, note, performedBy }) {
  const delta = Math.trunc(Number(points) || 0);
  if (delta === 0) { const e = new Error('points must be non-zero'); e.status = 400; throw e; }
  if (delta < 0 && (customer.loyaltyPoints || 0) + delta < 0) { const e = new Error('Cannot reduce below 0'); e.status = 400; throw e; }
  const updated = await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: delta } }, { new: true });
  await LoyaltyTransaction.create({ restaurantId, customerId: customer._id, type: 'adjust', points: delta, balanceAfter: updated.loyaltyPoints, note, performedBy });
  return updated.loyaltyPoints;
}
```

- [ ] **Step 4: Run the test — pass.**
- [ ] **Step 5: Commit** — `feat(loyalty): loyalty.service (resolve, earn, redeem, adjust)`

---

### Task 3: Earn + redeem wiring at settle

**Files:**
- Modify: `server/src/controllers/table.controller.js` (`markBillDone`), `server/src/controllers/order.controller.js` (`settleCounterOrder` + `createManualOrder` pay-&-punch)
- Test: `server/src/controllers/loyaltyAtSettle.test.js`

**Interfaces:**
- Consumes: `loyalty.service` (Task 2). Produces: the three settle endpoints accept `loyaltyRedeemPoints?` (int) and auto-earn after payment.

- [ ] **Step 1: Read** each settle path: `markBillDone` (session paid + `grandTotal` + the session's `customerPhone`/`customerName`, save ~line 95), `settleCounterOrder` + `createManualOrder` pay-&-punch (order paid + `order.total` + `order.customerId`/`customerPhone`). Note where the bill/`manualDiscount` is computed (so redeem can set it before) and where the order/session saves paid (so earn/commitRedeem run after). Load the `restaurant` doc (with `settings.loyalty` + plan) in each.

- [ ] **Step 2: Write the failing test** — `loyaltyAtSettle.test.js`: seed a loyalty-enabled restaurant (earn 10/₹100, redeem ₹1/pt, min 50) + a Customer (100 pts) + an unsettled counter order (₹300, customer by phone). Call `settleCounterOrder` with `{ paymentMethod:'cash', loyaltyRedeemPoints: 100 }`: assert the order's `total` dropped by ₹100 (redemption discount), the customer's points went 100 → `(100-100)+earn` where earn = floor(net/100*10) on the post-redemption net (₹200 → 20 pts) ⇒ final balance 20; a `redeem` txn (−100) + an `earn` txn (+20) exist. Then a settle with NO loyaltyRedeemPoints → only earn. Then `loyaltyRedeemPoints` above balance → 400, order NOT settled. (Read the Task-2 / cancelOrder test harness.)

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/loyaltyAtSettle.test.js` — FAIL.

- [ ] **Step 4: Implement** in EACH settle path:
  - **Redeem (before bill compute):** if `req.body.loyaltyRedeemPoints` and loyalty enabled: `const cust = await resolveCustomer(restaurantId, { customerId, phone })`; `const { points, redeemAmount } = previewRedeem(restaurant, cust, req.body.loyaltyRedeemPoints)` (let a thrown `err.status` 400 propagate via `next(err)` BEFORE committing the order paid); set the order/session `manualDiscount = { name: 'Loyalty redemption', discountType: 'fixed', type: 'fixed', value: redeemAmount, amount: redeemAmount }` (match the shape `computeSessionBill` consumes — read it) so the bill drops by `redeemAmount`. Remember `cust`+`points` for commit.
  - **Save** the order/session paid (existing logic; `grandTotal` now reflects the loyalty discount).
  - **After save:** if a redemption was previewed, `await commitRedeem({ restaurant, customer: cust, points, orderId/sessionId, performedBy })`. Then `try { await creditLoyaltyPoints({ restaurant, customer: cust, amount: <net grandTotal paid>, orderId/sessionId, performedBy }) } catch {}` (best-effort). For `markBillDone`, resolve the session's customer by `session.customerPhone` and key earn on `sessionId`; for the order paths key on `orderId`.
  - Earn runs on the **net** paid amount (post-redemption grandTotal).

- [ ] **Step 5: Run the test — pass.** Re-run existing settle tests (`settleCounterOrder.test.js`, markBillDone/bill tests) for no-regression (loyalty default-off ⇒ unchanged).
- [ ] **Step 6: Commit** — `feat(loyalty): earn on paid orders + redeem points at settle`

---

### Task 4: Customer loyalty endpoints

**Files:**
- Modify: `server/src/controllers/customer.controller.js` (+ the customers route file)
- Test: `server/src/controllers/customerLoyalty.test.js`

**Interfaces:**
- Produces: `GET /restaurants/:rid/customers/:customerId/loyalty` → `{ balance, transactions }`; `POST /restaurants/:rid/customers/:customerId/loyalty/adjust` body `{ points, note? }` → `{ balance }`. `listCustomers` payload already includes `loyaltyPoints` (lean returns it — confirm).

- [ ] **Step 1: Read** `customer.controller.js` (`listCustomers`, `getCustomerDetail`, `updateCustomer`) + the customers route file + auth used (owner/manager). Confirm the lean `listCustomers` rows include `loyaltyPoints` (add to the projection if `.select()` limits fields).

- [ ] **Step 2: Write the failing test** — seed a restaurant + customer (loyaltyPoints 30) + 2 LoyaltyTransactions. `getCustomerLoyalty` → `{ balance: 30, transactions: [<2, newest first>] }`. `adjustCustomerLoyalty` with `{ points: 20, note:'bonus' }` → balance 50 + an `adjust` txn; with `{ points: -100 }` → 400 (below 0); unknown customer → 404.

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/customerLoyalty.test.js` — FAIL.

- [ ] **Step 4: Implement** — `getCustomerLoyalty(req,res,next)`: load the customer (404), fetch its `LoyaltyTransaction`s (`sort createdAt desc`, limit ~50), return `{ balance: customer.loyaltyPoints, transactions }`. `adjustCustomerLoyalty(req,res,next)`: load the customer (404), `await adjustLoyaltyPoints({ restaurantId, customer, points: req.body.points, note: req.body.note, performedBy: { userId: req.user.id, name: req.user.name, role: req.user.role } })` (let 400s propagate), return `{ balance }`. Add the two routes with owner/manager auth (+ `requireActivePlan`). Ensure `listCustomers` returns `loyaltyPoints`.

- [ ] **Step 5: Run the test — pass.**
- [ ] **Step 6: Commit** — `feat(loyalty): customer loyalty balance/history + adjust endpoints`

---

### Task 5: Loyalty settings UI

**Files:**
- Create: `client/src/components/owner/LoyaltySettings.jsx`
- Modify: `client/src/pages/owner/SettingsPage.jsx`
- Test: `client/src/components/owner/__tests__/loyaltySettings.test.jsx`

**Interfaces:** Produces a section editing `settings.loyalty { enabled, earnPointsPer100, redeemValuePerPoint, minRedeemPoints }` saved via the existing settings PATCH.

- [ ] **Step 1: Read** the SettingsPage section pattern + the `PATCH /settings` + `refetch` save flow (mirror an existing section, e.g. `KotSettings.jsx` from the prior slice). Check how plan-gating is shown elsewhere (`hasPlanFeature(restaurant, 'loyaltyProgram')`).

- [ ] **Step 2: Write the failing test** — render `LoyaltySettings`; assert an **Enable** toggle (default from `settings.loyalty.enabled`) + three number inputs (earn / redeem value / min) with their current values; changing them + Save calls the save with `loyalty: { enabled, earnPointsPer100, redeemValuePerPoint, minRedeemPoints }`. (Mirror `KotSettings.test.jsx`.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/components/owner/__tests__/loyaltySettings.test.jsx` — FAIL.

- [ ] **Step 4: Implement** — `LoyaltySettings.jsx`: Enable toggle + 3 number inputs (labelled "Points earned per ₹100", "₹ value per point", "Minimum points to redeem") + a worked-example help line + Save → `onSave({ loyalty: {...} })`. Wire into SettingsPage as a section; if `!hasPlanFeature(restaurant,'loyaltyProgram')` show an upgrade hint instead of the controls. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(loyalty): owner loyalty settings (enable + rates)`

---

### Task 6: Customers page — points column + drawer balance/history/adjust

**Files:**
- Modify: `client/src/pages/owner/CustomersPage.jsx` + `client/src/pages/owner/CustomerDetailDrawer.jsx` + a customers api helper
- Test: `client/src/pages/owner/__tests__/customersLoyalty.test.jsx`

**Interfaces:** Consumes `GET …/customers/:id/loyalty` + `POST …/loyalty/adjust` (Task 4).

- [ ] **Step 1: Read** `CustomersPage.jsx` (list table columns + the lean customer rows include `loyaltyPoints`) + `CustomerDetailDrawer.jsx` (the stats/sections layout) + the customers api module.

- [ ] **Step 2: Write the failing test** — CustomersPage list with a customer `{ loyaltyPoints: 120 }` → a **Points** column shows `120`. CustomerDetailDrawer for that customer (mock `GET …/loyalty` → `{ balance:120, transactions:[…] }`) → shows the balance + the transaction list; an **Adjust** control sends `POST …/loyalty/adjust` with `{ points }`. (Mock axios; read an existing CustomersPage/drawer test.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/__tests__/customersLoyalty.test.jsx` — FAIL.

- [ ] **Step 4: Implement** — add a Points column to the list; in the drawer, fetch + show the balance + transaction history (earn/redeem/adjust with signed points + date) + an Adjust control (± points + note) calling the adjust endpoint then refetching. Add the api helpers. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(loyalty): customers page points column + balance/history/adjust drawer`

---

### Task 7: SettleSheet — redeem input

**Files:**
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/settleLoyaltyRedeem.test.jsx`

**Interfaces:** Sends `loyaltyRedeemPoints` to the settle endpoint (Task 3 consumes it).

- [ ] **Step 1: Read** `SettleSheet.jsx` (the parametrized session|cart|order modes + the discount/manualDiscount handling + how it knows the customer phone + the bill payload). Decide the balance source — prefer the bill payload (`bill.loyalty?.balance`) for session mode, or a prop for cart/order mode; the implementer threads the customer balance + `settings.loyalty` in.

- [ ] **Step 2: Write the failing test** — render SettleSheet with `loyalty: { enabled:true, balance:200, redeemValuePerPoint:1, minRedeemPoints:50 }` (+ a customer phone). Assert a **Redeem points** control showing the balance; entering `100` shows a `−₹100` preview; confirming the settle sends `loyaltyRedeemPoints: 100` in the body. With no phone / loyalty off → no redeem control. (Mirror the existing SettleSheet test harness.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/settleLoyaltyRedeem.test.jsx` — FAIL.

- [ ] **Step 4: Implement** — when a customer phone is present + loyalty enabled, render a Redeem control (points input ≤ balance, ≥ min, with a live `−₹(points × redeemValuePerPoint)` preview); include `loyaltyRedeemPoints` in the settle payload (session bill-done / counter settle / pay-&-punch). Mutually exclusive with the preset-discount picker (selecting one clears the other). Hidden when no phone / loyalty off. NO emoji. (Thread `loyalty`/balance from the parents — SpotMapPage / OrdersPage — reading `restaurant.settings.loyalty` + the bill payload; keep it minimal.)

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean. Re-run the existing SettleSheet tests (no-regression: redeem hidden when loyalty off ⇒ unchanged).
- [ ] **Step 6: Commit** — `feat(loyalty): redeem points at settle from the settle sheet`

---

### Task 8: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=120000 src/models/loyaltyModels.test.js src/services/loyalty.service.test.js src/controllers/loyaltyAtSettle.test.js src/controllers/customerLoyalty.test.js` — all pass; re-run an existing settle test (`settleCounterOrder.test.js`) for no-regression (loyalty default-off ⇒ unchanged).
- [ ] Client: `cd client && npx vitest run src/components/owner/__tests__/loyaltySettings.test.jsx src/pages/owner/__tests__/customersLoyalty.test.jsx src/pages/owner/spotmap/__tests__/settleLoyaltyRedeem.test.jsx && npm run build` — pass + clean.
- [ ] Manual smoke (dev, Sip & Kush): Settings → enable loyalty (earn 10/₹100, ₹1/pt, min 50) → take a counter order with a phone, Pay & punch → customer earns points (Customers page shows the balance + an earn txn). Re-settle for the same customer with redeem 50 → bill drops ₹50, balance reduced + a redeem txn, then earns on the net. Adjust ± from the drawer. With loyalty OFF, settle is unchanged.
- [ ] Commit any fixes: `test(loyalty): verification`.

---

## Self-Review notes (author)

- **Spec coverage:** A schema/config (Task 1), B earn (Task 2 service + Task 3 wiring), C redeem (Task 2 preview/commit + Task 3 wiring), D config UI (Task 5), E customers UI (Task 4 endpoints + Task 6 UI), F settle redeem (Task 7). All covered.
- **Type consistency:** `settings.loyalty { enabled, earnPointsPer100, redeemValuePerPoint, minRedeemPoints }` identical across Tasks 1/2/3/5/7; `LoyaltyTransaction` shape + `creditLoyaltyPoints/previewRedeem/commitRedeem/adjustLoyaltyPoints/resolveCustomer` signatures consistent across Tasks 2/3/4; `loyaltyRedeemPoints` body field identical in Tasks 3/7; `{ balance, transactions }` endpoint shape identical in Tasks 4/6.
- **Default-preserving** is asserted directly: Task 3 no-regression (loyalty off ⇒ settle unchanged), Task 2 disabled-restaurant no-op, Task 7 redeem hidden when off.
- **Risk:** Task 3 touches the three hot settle paths — earn is best-effort (try/catch), redeem validates BEFORE committing the order paid (400 propagates), and the manualDiscount shape must match what `computeSessionBill` consumes (Step 1 reads it). The redeem+earn ordering (deduct/commit after save, earn on net) is the subtle part — Task 3's test asserts the exact 100→20 balance to pin it.
