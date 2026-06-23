# Loyalty Program (Points) — Design Spec

**Date:** 2026-06-23 · `[global]` owner feature (all segments). Greenfield — no loyalty exists today.

A points-based loyalty program: customers **earn** points on paid orders and **redeem** them for a discount at settle (staff-applied, looked up by phone). Hangs off the existing `Customer` model (phone-keyed, per restaurant) and the existing settle + manual-discount machinery.

**Locked decisions:** Points model (decoupled earn + redeem rates). Redeem = staff at settle (customer-PWA self-service is Phase 2). MVP = the core loop only.

**Phase 2 (noted, NOT built here):** tiers / bonus earn rates, birthday bonus, point expiry, customer-PWA balance + self-redeem.

---

## A. Data model + config

- **`Customer.loyaltyPoints`** — `{ type: Number, default: 0 }` (the denormalized balance for fast lookup; the ledger below is the audit/source of truth).
- **`LoyaltyTransaction`** (NEW collection, append-only — like `StockLog`):
  ```js
  {
    restaurantId, customerId,                 // refs
    type: 'earn' | 'redeem' | 'adjust',
    points: Number,                            // signed: + earn/positive-adjust, − redeem/negative-adjust
    balanceAfter: Number,                      // customer balance after this txn
    orderId?: ObjectId, sessionId?: ObjectId,  // the paid order/session (earn/redeem)
    note?: String,                             // for adjust / redemption label
    performedBy?: { userId, name, role },      // staff who triggered it (null for auto-earn)
    createdAt,
  }
  ```
  Indexes: `{ restaurantId, customerId, createdAt }` (history); **partial-unique** `{ restaurantId, orderId, type:'earn' }` and `{ restaurantId, sessionId, type:'earn' }` (idempotent earn — never double-credit one order/session).
- **`Restaurant.settings.loyalty`**:
  ```js
  loyalty: {
    enabled:            { type: Boolean, default: false },
    earnPointsPer100:   { type: Number, default: 0 },   // points earned per ₹100 of net paid
    redeemValuePerPoint:{ type: Number, default: 0 },   // ₹ value of 1 point when redeemed
    minRedeemPoints:    { type: Number, default: 0 },   // min points per redemption
  }
  ```
- **Plan feature `loyaltyProgram`** in `config/plans.js` — Growth+ (mirror `repeatCustomer`). All loyalty endpoints + earn/redeem are no-ops/gated when the feature is off or `settings.loyalty.enabled !== true`.

---

## B. Earn — credit points on paid orders

A shared service `creditLoyaltyPoints({ restaurant, customer, amount, orderId?, sessionId?, performedBy })` in a new `server/src/services/loyalty.service.js`:
- No-op if `!restaurant.settings?.loyalty?.enabled` or no `loyaltyProgram` feature or no `customer` or `amount <= 0`.
- **Idempotent:** if an `earn` `LoyaltyTransaction` already exists for this `orderId`/`sessionId`, do nothing (the partial-unique index is the backstop).
- `points = Math.floor((amount / 100) * earnPointsPer100)`; if `points <= 0` skip.
- Atomically increment `Customer.loyaltyPoints` (via `$inc`) and write the `earn` transaction with `balanceAfter`.

**Hooks (after payment is recorded):**
- **Dine-in** — `markBillDone` (`table.controller.js`): after the session is marked paid, resolve the **session's customer** (find/create `Customer` by the session's `customerPhone`), credit on the **session grand total** (`amount = grandTotal`), keyed on `sessionId` (one earn per session).
- **Counter pay-later** — `settleCounterOrder`: after `order.save()` paid, resolve the **order's customer** (by `order.customerId` else `order.customerPhone`), credit on `order.total`, keyed on `orderId`.
- **Pay-&-punch** — `createManualOrder` (when paid at punch): same as counter, on `order.total`, keyed on `orderId`.

Earn is on the **net paid** amount (post-discount/redemption). Best-effort (try/catch — a loyalty failure never blocks the settle).

---

## C. Redeem — points → discount at settle

The existing settle endpoints (`markBillDone`, `settleCounterOrder`, `createManualOrder` pay-&-punch) accept an optional **`loyaltyRedeemPoints`** (integer) in the body.

Server (when present + loyalty enabled):
- Resolve the customer (session/order as in §B). Validate: `loyaltyRedeemPoints >= minRedeemPoints`, `<= customer.loyaltyPoints`, and `> 0` → else 400 `{ error }`.
- `redeemAmount = loyaltyRedeemPoints * redeemValuePerPoint` (capped to the bill subtotal).
- Apply it as the bill's **manual discount**: set the order/session `manualDiscount = { name: 'Loyalty redemption', type: 'fixed', value: redeemAmount }` so `computeSessionBill` reduces the grand total. (MVP: loyalty redemption and a preset manual discount are **mutually exclusive** — both write the single `manualDiscount` slot; the client offers one or the other.)
- Atomically **decrement** `Customer.loyaltyPoints` by `loyaltyRedeemPoints` and write a `redeem` `LoyaltyTransaction` (negative points, orderId/sessionId, performedBy = the settling user).
- Then earn (§B) runs on the **post-redemption net** amount.
- Atomicity: validate + deduct + apply before committing the settle; if the settle then fails, the redemption must not leave points deducted (do the deduction in the same flow that commits the paid order, and on failure don't deduct — order the writes so points are deducted only once the order is saved paid).

---

## D. Owner config UI

A **Loyalty** settings section (a new component on the Settings page, or under the Customers area): an **enable** toggle + **earnPointsPer100** + **redeemValuePerPoint** + **minRedeemPoints**, saved via the existing `PATCH /settings`. Help text with a worked example ("Earn 10 points per ₹100; 100 points = ₹10 off"). Gated on the `loyaltyProgram` plan feature (show an upgrade hint if off). NO emoji.

---

## E. Customers UI — balance + history + adjust

`CustomersPage.jsx` + `CustomerDetailDrawer.jsx`:
- **List:** a **Points** column (the customer's `loyaltyPoints`). (Optional summary card "Total points outstanding" — nice-to-have.)
- **Detail drawer:** the points **balance** + the **transaction history** (earn/redeem/adjust list from `LoyaltyTransaction`) + a manual **Adjust** control (± points with a note) → `POST /restaurants/:rid/customers/:customerId/loyalty/adjust { points, note }` (owner/manager; writes an `adjust` transaction + updates balance). 
- New server endpoints: `GET /restaurants/:rid/customers/:customerId/loyalty` → `{ balance, transactions }`; `POST …/loyalty/adjust`. The Customers list already returns customers — include `loyaltyPoints` in that payload.

---

## F. Settle sheet — balance lookup + redeem

In `SettleSheet.jsx` (now parametrized session|cart|order): when a customer **phone** is present and `settings.loyalty.enabled`:
- Look up + show the customer's **balance** (the settle bill payload / a small fetch by phone → `{ balance }`, reusing the identify/customer lookup).
- A **Redeem** control: an input for points-to-redeem (≤ balance, ≥ minRedeem) with a **live ₹ preview** (`points × redeemValuePerPoint`). On settle, send `loyaltyRedeemPoints` to the settle endpoint (which applies the discount + deducts — §C). The redeem control and the preset-discount picker are mutually exclusive (share the manual-discount slot).
- When no phone / loyalty off, the redeem control is hidden (unchanged settle).

---

## Testing

- **Server (`node --test` + mongomemory):**
  - `loyalty.service` `creditLoyaltyPoints`: earns `floor(amount/100 × rate)`, increments balance, writes an `earn` txn; **idempotent** (second call for the same orderId/sessionId is a no-op); no-op when disabled / no customer / 0 points.
  - Redeem in a settle endpoint: valid → discount applied (bill grandTotal drops by `points × value`) + points deducted + `redeem` txn; invalid (> balance, < minRedeem) → 400, no deduction; earn then runs on the net.
  - Adjust endpoint: ± points writes an `adjust` txn + updates balance; owner/manager only.
  - Schema round-trip (Customer.loyaltyPoints default 0; settings.loyalty defaults; LoyaltyTransaction).
- **Client (vitest):** Loyalty settings renders + saves the shape; CustomersPage shows the Points column; the drawer shows balance + history + adjust; SettleSheet shows balance + redeem input (with phone + enabled) and sends `loyaltyRedeemPoints`, hidden otherwise.
- Build passes; no-regression on settle/customers/settings suites (settle with no loyalty = unchanged; the `loyalty.enabled:false` default keeps every existing restaurant's settle byte-identical).

## Global constraints
- **Default-off / default-preserving:** `settings.loyalty.enabled` defaults `false` ⇒ no earn, no redeem UI, settle unchanged for every existing restaurant. Gated on the `loyaltyProgram` plan feature.
- Reuse: the `Customer` model (phone-keyed), `computeSessionBill` manual-discount slot for redemption, the settle hooks for earn, the Customers page/drawer for UI. Don't duplicate bill math.
- Earn/redeem are **best-effort** around settle — a loyalty error never blocks taking payment.
- Ledger is append-only; balance is `$inc`-mutated alongside each txn. NO emoji. Owner/manager for config + adjust.

## Open decisions (resolve in planning)
- Exact customer resolution for a dine-in **session** (the session carries `customerPhone`/`customerName`; find-or-create the `Customer` by phone at settle if `order.customerId` isn't set).
- Whether the settle-sheet balance comes from the bill payload (preferred — add `loyalty: { balance }` to the bill response) or a separate fetch by phone.
- Where the Loyalty settings section lives (Settings page vs a Customers-area tab) — pick what fits the existing settings pattern.
