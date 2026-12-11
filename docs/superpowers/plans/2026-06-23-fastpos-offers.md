# Offers in Fast POS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface + apply the existing `Offer` system in Fast POS across three surfaces — an "Offers" category in the order screen, a cart hint, and apply-at-settle — with the server authoritatively validating every applied offer.

**Architecture:** Extract `createOrder`'s inline offer logic into a shared server `offer.service.js` (`resolveAppliedOffer`) and reuse it in the Fast POS order/settle paths so an offer is recorded as `Order.appliedOffer` (which `computeBill`/`computeSessionBill` already subtract). A pure client `offerEligibility.js` mirrors the rules for display/preview. Counter orders carry `offerId` into `createManualOrder`/`settleCounterOrder`; dine-in session offers reuse the existing `POST /tables/:id/discount` + `replaceOffer` path. One bill discount at a time (offer XOR manual discount XOR loyalty).

**Tech Stack:** Node ESM + Mongoose + `node --test` (+ mongodb-memory-server); React + Vite + Vitest (node 22 x64).

## Global Constraints

- **Default-preserving:** orders with no offer behave exactly as today (`appliedOffer` absent → no discount). The "Offers" chip is hidden when `offers.length === 0`. No new model fields; no duplicated bill math.
- **Server re-validates** every applied offer via `resolveAppliedOffer` — never trust the client's preview amount (counter path). One discount at a time, enforced server-side (offer + manualDiscount/loyaltyRedeemPoints together → 400).
- Reuse `Offer`, `Order.appliedOffer`, `computeBill`/`computeSessionBill`, the existing `replaceOffer` session-discount path, and the `offers` already passed to `OrderScreen`.
- NO emoji (inline SVG). Server DB tests: `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=N`. Client tests node 22 x64; client tasks end with `npm run build`. Do NOT commit `sdd/` files.

---

## File Structure

- `server/src/services/offer.service.js` — NEW: `resolveAppliedOffer` (authoritative validate+compute) (Task 1).
- `server/src/controllers/order.controller.js` — `createOrder` refactor (Task 1); `createManualOrder` + `settleCounterOrder` accept `offerId`/`offerCode` (Task 2).
- `client/src/pages/owner/spotmap/offerEligibility.js` — NEW: pure `evaluateOffers` for display/preview (Task 3).
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — Offers category + cart hint + carry `offerId` (Task 4).
- `client/src/pages/owner/spotmap/SettleSheet.jsx` — OFFERS block + promo code + send `offerId` (Task 5).

---

### Task 1: Server — extract `offer.service.js` + refactor `createOrder`

**Files:**
- Create: `server/src/services/offer.service.js`
- Modify: `server/src/controllers/order.controller.js` (`createOrder` ~405–474)
- Test: `server/src/services/offer.service.test.js`

**Interfaces:**
- Produces: `resolveAppliedOffer({ restaurantId, offerId, offerCode, items, subtotal }) → { appliedOffer: { offerId, code, label, discountAmount }, discountAmount }`. `items`: `[{ menuItemId, price, quantity }]`. Throws `err` with `err.status = 400` + message on invalid/ineligible. Does NOT bump `usageCount`.

- [ ] **Step 1: Write the failing test** — `offer.service.test.js` (mongomemory): seed a restaurant + 2 MenuItems. Cover, creating `Offer` docs and calling `resolveAppliedOffer`:
  - percentage 20% over subtotal 500 → `discountAmount` 100, `appliedOffer.label` set.
  - fixed ₹100, subtotal 500 → 100; fixed ₹600 capped to subtotal 500 → 500.
  - combo (`comboItems` present in cart, `comboPrice`) → `comboItemTotal − comboPrice`.
  - `itemIds`-scoped: discount computed only on matching items' subtotal.
  - `minOrderAmount` 800 with subtotal 500 → throws status 400.
  - inactive / outside `startAt..endAt` / over `maxUses` → throws 400.
  - by `offerCode` (case/trim) resolves the same offer.

- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/services/offer.service.test.js` — FAIL.

- [ ] **Step 3: Implement.** Read `order.controller.js` lines ~405–474 and move the logic verbatim into the service:
  ```js
  import Offer from '../models/Offer.js';
  const bad = (m) => { const e = new Error(m); e.status = 400; return e; };
  export async function resolveAppliedOffer({ restaurantId, offerId, offerCode, items, subtotal }) {
    const now = new Date();
    const q = { restaurantId, isActive: true, startAt: { $lte: now }, endAt: { $gte: now } };
    if (offerId) q._id = offerId; else q.code = String(offerCode).trim();
    const offer = await Offer.findOne(q).lean();
    if (!offer) throw bad('Invalid or expired offer code');
    if (offer.maxUses != null && (offer.usageCount || 0) >= offer.maxUses) throw bad('This offer has reached its usage limit');
    let applicableSubtotal = subtotal;
    if (Array.isArray(offer.itemIds) && offer.itemIds.length > 0) {
      const idSet = new Set(offer.itemIds.map((id) => id.toString()));
      applicableSubtotal = items.filter((i) => i.menuItemId && idSet.has(i.menuItemId.toString()))
        .reduce((s, i) => s + i.price * i.quantity, 0);
    }
    const minOrder = Number(offer.minOrderAmount) || 0;
    if (applicableSubtotal < minOrder) throw bad(minOrder ? `This offer requires a minimum order of ₹${minOrder}` : 'Offer not applicable to this order');
    let discountAmount = 0;
    if (offer.type === 'combo') {
      if (!Array.isArray(offer.comboItems) || offer.comboItems.length === 0) throw bad('Invalid combo offer configuration');
      for (const ci of offer.comboItems) {
        const match = items.find((oi) => oi.menuItemId?.toString() === ci.itemId.toString());
        if (!match || match.quantity < (ci.qty || 1)) throw bad('Combo requires all items in cart with sufficient quantity');
      }
      const comboItemTotal = offer.comboItems.reduce((s, ci) => {
        const match = items.find((oi) => oi.menuItemId?.toString() === ci.itemId.toString());
        return s + (match ? match.price * (ci.qty || 1) : 0);
      }, 0);
      discountAmount = Math.max(0, comboItemTotal - (offer.comboPrice || 0));
    } else if (offer.type === 'percentage') {
      discountAmount = Math.round((applicableSubtotal * Math.min(100, Math.max(0, offer.value))) / 100);
    } else {
      discountAmount = Math.min(offer.value, applicableSubtotal);
    }
    discountAmount = Math.min(discountAmount, subtotal);
    return { appliedOffer: { offerId: offer._id, code: offer.code || undefined, label: offer.label, discountAmount }, discountAmount };
  }
  ```
  Then in `createOrder`, replace the inline block (405–474) with a call: build `items` as `[{ menuItemId, price, quantity }]`, `const { appliedOffer } = offerId||offerCode ? await resolveAppliedOffer({ restaurantId, offerId, offerCode, items: orderItems, subtotal }) : { appliedOffer: undefined };` — preserve the 400 responses (catch `err.status===400` → `res.status(400).json({ error: err.message })`, or let the global handler do it). Keep the existing `usageCount` bump at its current site (line ~626).

- [ ] **Step 4: Run the test — pass.** Re-run existing public-order tests that exercise offers (grep `appliedOffer`/`offerId` in `src/**/*.test.js`) for no-regression.
- [ ] **Step 5: Commit** — `refactor(offers): extract resolveAppliedOffer service; createOrder uses it`

---

### Task 2: Server — apply `offerId` in `createManualOrder` + `settleCounterOrder`

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`, `settleCounterOrder`)
- Test: `server/src/controllers/manualOrderOffer.test.js`

**Interfaces:** Consumes `resolveAppliedOffer` (Task 1). Produces: both endpoints accept `offerId`/`offerCode` → set `order.appliedOffer` + bump `Offer.usageCount`; reject offer + other discount together.

- [ ] **Step 1: Read** `createManualOrder` (where `subtotal` + `items` are built + the order doc is created ~line 217; the loyalty `manualDiscount` handling) and `settleCounterOrder`. Note where `manualDiscount`/`loyaltyRedeemPoints` are read (for the mutual-exclusivity guard).

- [ ] **Step 2: Write the failing test** — `manualOrderOffer.test.js` (mongomemory; mirror `loyaltyAtSettle.test.js` harness): seed restaurant + menu item (₹200) + a percentage offer (20%). 
  - `createManualOrder` `{ items:[{menuItemId, quantity:2}], orderType:'counter', offerId }` → order created with `appliedOffer.discountAmount` 80, `order.total` reflects −80, `Offer.usageCount` incremented to 1.
  - `createManualOrder` with `offerId` AND `manualDiscount` → 400 `{ error }`, no order.
  - `settleCounterOrder` on an unpaid counter order with `offerId` → applies `appliedOffer` + settles; bill −80.
  - invalid `offerId` → 400, no order/settle.

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/manualOrderOffer.test.js` — FAIL.

- [ ] **Step 4: Implement.**
  - Import `resolveAppliedOffer`. In both endpoints: read `offerId`/`offerCode` from `req.body`.
  - **Mutual exclusivity:** if `(offerId || offerCode) && (req.body.manualDiscount || req.body.loyaltyRedeemPoints)` → `return res.status(400).json({ error: 'Only one discount can be applied' })`.
  - In `createManualOrder`: after `subtotal` + `orderItems` are built and BEFORE the order is saved, if `offerId||offerCode`, `const { appliedOffer } = await resolveAppliedOffer({ restaurantId, offerId, offerCode, items: orderItems.map((i)=>({menuItemId:i.menuItemId, price:i.price, quantity:i.quantity})), subtotal })` (let a thrown `err.status` 400 propagate via `next(err)` before saving); set `appliedOffer` on the order doc (add `...(appliedOffer && { appliedOffer })`). After save, bump `Offer.updateOne({_id: appliedOffer.offerId}, { $inc: { usageCount: 1 } })` (best-effort, mirror createOrder).
  - In `settleCounterOrder`: same — resolve over the order's items + subtotal, set `order.appliedOffer`, bump usageCount, before computing the settle bill (so `computeBill`/`computeSessionBill` subtract it).

- [ ] **Step 5: Run the test — pass.** Re-run `src/controllers/settleCounterOrder.test.js` + `loyaltyAtSettle.test.js` (no-regression — no offer ⇒ unchanged).
- [ ] **Step 6: Commit** — `feat(offers): apply offerId in createManualOrder + settleCounterOrder (+mutual exclusivity)`

---

### Task 3: Client — `offerEligibility.js` (pure preview/eligibility)

**Files:**
- Create: `client/src/pages/owner/spotmap/offerEligibility.js`
- Test: `client/src/pages/owner/spotmap/__tests__/offerEligibility.test.js`

**Interfaces:** Produces `evaluateOffers(offers, items, subtotal, now = Date.now()) → [{ offerId, label, code, type, eligible, discountPreview, reason }]`. `items`: `[{ menuItemId, price, quantity }]`. Mirrors `resolveAppliedOffer` rules; `reason` is a short ineligibility string ('Add ₹X more', 'Not active now', 'Usage limit reached', 'Combo items missing').

- [ ] **Step 1: Write the failing test** — `offerEligibility.test.js` (vitest, pure): offers = percentage(20%, min 0), fixed(₹100, min 800), combo, expired(endAt past). With subtotal 500/items:
  - percentage → `eligible:true`, `discountPreview:100`.
  - fixed min-800 → `eligible:false`, `reason:'Add ₹300 more'`, `discountPreview:0`.
  - expired → `eligible:false`, `reason` contains 'active'.
  - combo missing items → `eligible:false`, `reason:'Combo items missing'`; combo with items present → eligible + preview = comboItemTotal − comboPrice.

- [ ] **Step 2: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/offerEligibility.test.js` — FAIL.

- [ ] **Step 3: Implement** `evaluateOffers`: filter to `isActive` + within `[startAt, endAt]` (else eligible:false reason 'Not active now'); over `maxUses` → reason 'Usage limit reached'; compute `applicableSubtotal` (itemIds), `minOrderAmount` → reason `Add ₹${min-applicable} more`; compute `discountPreview` by type exactly like `resolveAppliedOffer` (combo: require items, `comboItemTotal − comboPrice`; percentage; fixed; cap to subtotal). Return one row per offer with `eligible`/`discountPreview`/`reason`. NO emoji.

- [ ] **Step 4: Run the test — pass.**
- [ ] **Step 5: Commit** — `feat(offers): client offer eligibility/preview util`

---

### Task 4: Client — OrderScreen Offers category + cart hint

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx`

**Interfaces:** Consumes `evaluateOffers` (Task 3). Produces: order screen selects an offer → punch payload includes `offerId` (XOR manualDiscount).

- [ ] **Step 1: Read** OrderScreen: the category bar (`categories.map` ~line 500), the `shown`/`cat` render (~176–195, 491), the `add` fn, the cart panels (sidebar ~607, mobile sheet), and `punchWithPayload` (~345, payload build). Note the `offers` prop + `itemsTotal`.

- [ ] **Step 2: Write the failing test** — `orderScreenOffers.test.jsx` (mirror `OrderScreen.test.jsx` harness; `offers` prop = `[{ _id:'of1', label:'15% off', type:'percentage', value:15, isActive:true, startAt:<past>, endAt:<future> }]`): 
  - an "Offers" chip appears in the category bar; clicking it shows the offer card "15% off".
  - clicking the eligible offer card then adding an item + Punch → `axios.post` payload includes `offerId:'of1'` and NOT `manualDiscount`.
  - with `offers=[]`, no Offers chip is rendered.
  - the cart shows an offer hint ("15% off") once selected.

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx` — FAIL.

- [ ] **Step 4: Implement** (invoke ui-ux-pro-max for the chip + cards + hint):
  - Add `const [selectedOfferId, setSelectedOfferId] = useState(null);`.
  - When `offers?.length`, include an `'offers'` entry in `categories` (after 'all'); style its chip amber. When `cat === 'offers'`, render offer **cards** (from `evaluateOffers(offers, cart, itemsTotal)`) instead of menu tiles: label + terms + "Saves ₹X" (eligible) or dimmed + `reason`. Tapping an eligible **non-combo** card toggles `setSelectedOfferId`; tapping a **combo** card calls `add()` for each `comboItem` (×qty) then selects it. Selecting an offer is fine to leave manual-discount to the SettleSheet (OrderScreen has no manual-discount UI) — just set `selectedOfferId`.
  - Cart hint (sidebar + mobile sheet): when `selectedOfferId`, show "Offer: <label> −₹<preview>" with a clear (×) that sets null.
  - In `punchWithPayload`: when `selectedOfferId`, add `payload.offerId = selectedOfferId` (both spot + counter branches). NO emoji.

- [ ] **Step 5: Run the test + re-run `OrderScreen.test.jsx` (no-regression) + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): OrderScreen Offers category + cart hint`

---

### Task 5: Client — SettleSheet OFFERS block + promo code

**Files:**
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/settleOffers.test.jsx`

**Interfaces:** Consumes `evaluateOffers` (Task 3). Produces: settle payload carries `offerId` (counter) or applies offer-as-discount + `replaceOffer` (session); mutually exclusive with manualDiscount + loyalty.

- [ ] **Step 1: Read** SettleSheet: `manualDiscount` state + the discount PickerPanel, the loyalty redeem block + its mutual-exclusivity ("discount clears redeem points" ~254), `onConfirm` signature (cart/order), and the session-mode discount POST (`/tables/:id/discount` with `manualDiscount` + `replaceOffer`). Accept new props: `offers` (array) + (session) the eligible list comes from `offers` + the bill.

- [ ] **Step 2: Write the failing test** — `settleOffers.test.jsx`: render SettleSheet (cart mode) with `offers=[{_id:'of1',label:'15% off',type:'percentage',value:15,isActive,startAt,endAt}]`, lineItems totalling 400. Assert an OFFERS block lists "15% off (−₹60)"; selecting it then confirming calls `onConfirm` with `offerId:'of1'` (and not manualDiscount); a promo-code input + Apply resolves a code-only offer. Selecting an offer disables the discount presets + loyalty (assert the discount preset is visually disabled / clears manualDiscount).

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/settleOffers.test.jsx` — FAIL.

- [ ] **Step 4: Implement** (invoke ui-ux-pro-max):
  - Add `const [selectedOfferId, setSelectedOfferId] = useState(initialOfferId ?? null)` (accept an `offerId` prop to pre-select from OrderScreen) + `promoCode` state.
  - Render an OFFERS block above the discount presets: eligible offers (from `evaluateOffers(offers, items, subtotal)`) as chips + a promo-code input with Apply (resolves an `offerCode` against `offers` client-side for display; the server re-validates). Selecting an offer **clears** `manualDiscount` + `redeemPoints` (mutual exclusivity, mirror the existing "discount clears redeem"); selecting a discount/redeem clears `selectedOfferId`.
  - Bill preview subtracts the selected offer's preview.
  - On confirm: cart/order mode → `onConfirm(paymentFields, manualDiscount, { offerId: selectedOfferId })` (extend the callback; update OrderScreen's cart/order `onConfirm` handlers to forward `offerId` into the punch/settle payload). Session mode → apply via the existing `/tables/:id/discount` POST sending the offer as `{ name: label, type:'fixed', value: preview }` + `replaceOffer:true`. NO emoji.

- [ ] **Step 5: Run the test + re-run `SettleSheet.test.jsx` + `settleLoyaltyRedeem.test.jsx` (no-regression) + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): SettleSheet OFFERS block + promo code`

---

### Task 6: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=120000 src/services/offer.service.test.js src/controllers/manualOrderOffer.test.js src/controllers/settleCounterOrder.test.js src/controllers/loyaltyAtSettle.test.js` — all pass.
- [ ] Client: `cd client && npx vitest run src/pages/owner/spotmap/ && npm run build` — pass + clean.
- [ ] Manual smoke (dev, 9 Teas — it has active offers? if not, create one on the Offers page): order screen → Offers category shows cards; select one → cart hint; settle → OFFERS block, offer applied, bill drops; selecting an offer disables manual discount + loyalty. With no offers, the chip is hidden and settle is unchanged.
- [ ] Commit any fixes: `test(offers): verification`.

---

## Self-Review notes (author)
- **Spec coverage:** §A service (Task 1), §B apply paths (Task 2 counter; session via existing `/discount`+`replaceOffer` in Task 5), §C Offers category (Task 4), §D cart hint (Task 4), §E settle (Task 5), eligibility util (Task 3). Mutual-exclusivity server guard (Task 2) + client (Tasks 4/5). Combo-adds-items (Task 4).
- **Type consistency:** `resolveAppliedOffer({restaurantId, offerId, offerCode, items, subtotal})→{appliedOffer,discountAmount}` (Tasks 1/2); `evaluateOffers(offers, items, subtotal)→[{offerId,label,code,type,eligible,discountPreview,reason}]` (Tasks 3/4/5); payload `offerId` (Tasks 2/4/5); `Order.appliedOffer {offerId,code,label,discountAmount}` reused throughout.
- **Default-preserving** asserted: no-offer paths unchanged (Task 2 no-regression, Task 4 `offers=[]` no chip, Task 5 no-regression).
- **Risk:** the `onConfirm` signature extension (Task 5) ripples to OrderScreen's cart/order handlers — Task 5 Step 1 reads them and Step 4 updates them; the no-regression SettleSheet/OrderScreen suites catch breakage.
