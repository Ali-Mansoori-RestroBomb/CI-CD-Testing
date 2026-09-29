# Rule Conditions & Purchasing — Design

**Date:** 2026-08-11
**Branch:** `feat/inventory-redesign` (worktree, off `test`)
**Extends:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md`
**Status:** Draft — assumptions in §9 need the owner's confirmation

---

## 1. Why

Two requests, one standard to meet.

**The requests.** A rule cannot yet say *"…but only on takeaway"*, and a direct menu→ingredient link cannot yet say *"…100 ml for the Half"* from the screen an owner actually uses. Separately, purchasing is manual: an owner notices something is low, remembers a supplier, and types out a message.

**The standard.** *"Inventory should never be a problem."* That is a quality bar, not a feature, and it is the more demanding of the two asks. A conditions system that made owners fill a size × channel matrix for every dish would close the gap and still fail the bar. Everything below defaults to nothing-to-configure, and earns each field it asks for.

### The two concrete gaps

**Gap A — a rule cannot express a condition.** A `recipes_v2` line has `variants` (a different quantity per size) but no condition field at all. Legacy already surpassed this: `PackagingRule` gained `variantMatch` and `orderTypeMatch` in July (`a12df3f5`), so packaging can differ by size and by channel. The v2 migration therefore *refuses* those rules rather than migrating them unconditionally, which would over-deduct on every sale — `migrate-inventory-v2.js:371`:

> *"A v2 recipe line has no condition field, so a rule that only applies to one order type or one variant cannot be expressed. Flag rather than migrate it as unconditional."*

That refusal is correct and it is also a blocker: **Radhe Desserts has 36 such rules and cannot be cut over to v2 until v2 can hold them.**

**Gap B — per-variant quantities exist in the data but not in the UI.** `MenuItem.stockLink.variantQuantities` is in the model, the migration carries it (`:306`), and the engine resolves it (`orderScopes.js:lineQuantity`). But `StockLinkPage.jsx` contains no mention of variants — grep returns nothing. So the capability ships, and no owner can reach it.

**Gap C — purchasing is entirely manual.** `Supplier` already knows `leadTimeDays` and which ingredients it supplies. `Ingredient` knows `par`, `suggestedPar`, `cost`, `packSize` and `supplierId`. `PurchaseOrder` already has `draft → sent → partial → received`. Every part exists; nothing joins them up.

### Goals

1. A rule can say *when* it applies, without anyone being asked when it does not matter.
2. One editor writes every rule, including one-line links, with per-variant quantities on any line.
3. An owner is told what to order, by whom, before running out — and sends it in one tap.
4. Receiving a delivery is the same act as recording the stock and the price.

### Non-goals

- **No vendor portal and no vendor logins.** See §9.
- No invoice OCR, no three-way match, no payment scheduling.
- No auto-sending of orders. See §9.
- No change to how variance, cadence or the daily register work (Slice 4 owns those).

---

## 2. Part A — Conditions on a rule

### 2.1 Where the condition lives

On the **line**, not the rule.

```
Recipe {
  scope, match, yield,
  lines: [{
    ingredientId, qty, unit,
    variants: [{ key, label, qty }],      // already exists — quantity per size
    when: { orderType, variantKey },      // NEW — whether this line applies at all
  }]
}
```

Both `when` fields default to `null`, meaning *always*. A line with no condition behaves exactly as it does today, so every existing rule is unaffected and nothing needs migrating.

**Why the line and not the rule.** The unique index on `(restaurantId, scope, match)` is load-bearing — the original spec calls it *"what makes the legacy recipe-vs-stockLink precedence problem impossible, and what stops one editor silently overwriting another's units."* Putting the condition on the rule would force two `item` rules for one dish (one for dine-in, one for takeaway) and the index would forbid it. Putting it on the line keeps one rule per dish and lets its lines differ.

It also matches how a kitchen actually describes this: *"the dish is the dish; the box only happens on takeaway."*

### 2.2 `variants` and `when.variantKey` are different questions

Worth stating plainly, because they look similar and are not:

| | Question | Example |
|---|---|---|
| `variants[]` | **How much**, per size | Half = 100 ml, Full = 200 ml |
| `when.variantKey` | **Whether at all**, for one size | the small bowl, only on the Small |

A line can use either, or both. A dish whose Half uses less paneer needs `variants`. A dish whose Small ships in a different container needs `when.variantKey` on the container line.

### 2.3 Resolution

In `server/src/services/v2/orderScopes.js`, one guard before a line contributes:

- if `when.orderType` is set and differs from `order.orderType` → skip the line
- if `when.variantKey` is set and differs from the ordered line's `variantKey` → skip the line

**One trap to close by validation.** `bill` and `order_type` scoped rules fire once per order with an empty variant, so a line carrying `when.variantKey` inside one of them can never match. That is a rule the owner wrote which will silently never fire — the worst kind. The editor refuses it, and the API rejects it, rather than saving something inert.

### 2.4 The migration stops refusing

`migrate-inventory-v2.js` currently flags `packaging_rule_conditional` and skips. It becomes a straight conversion:

- `PackagingRule.variantMatch` → `lines[].when.variantKey`
- `PackagingRule.orderTypeMatch` → `lines[].when.orderType`

Radhe's 36 rules migrate. The `packaging_rule_conditional` flag reason is deleted, not left dangling.

### 2.5 Part A also closes the link-item gap

In v2 a stock link *is* a one-line `item` recipe — the original spec §5.2 already says so: *"Stock links → a line in Recipes & mixes; a drink that IS an ingredient is a one-line recipe."* So there is no separate stock-link screen to fix. The one editor writes:

- a full recipe (many lines),
- a one-line link (a drink that is an ingredient),
- packaging lines,
- and any of the above with per-variant quantities and conditions.

**`StockLinkPage.jsx` is retired**, not extended. It is the screen whose absence of variant support caused the gap.

---

## 3. Part A — the editor, and the "never a problem" standard

Three commitments, each a thing the editor must *not* do:

**Ask for nothing by default.** A new line has an ingredient and a quantity. No variant column, no condition row. A "differs by size" control adds the variant column; an "only sometimes" control adds the condition row. An owner who never needs either never sees either.

**Never show a matrix.** Size × channel for every line is a spreadsheet, and a spreadsheet is how inventory becomes a problem. Conditions are added per line, by exception.

**Say what is not covered.** An owner cannot fix what they cannot see. The editor's landing view answers one question before it is asked: *which dishes consume nothing?* A dish with no `item` rule, no matching `category` rule and no stock link deducts nothing when it sells, and today the only way to discover that is to notice the stock never moves. The aggregator side already has this idea as `AggregatorAlert(type: 'unmapped_item')`; this is the same idea for recipes.

That last one is the single highest-value item in Part A for the stated bar, and it costs one aggregation.

---

## 4. Part B — Purchasing

### 4.1 What already exists

Almost all of it. This part is mostly wiring.

| Piece | State |
|---|---|
| `Supplier` | has `phone`, `email`, `items[]` (ingredient refs), `leadTimeDays`, `paymentTerms` |
| `Ingredient` (v2) | has `par`, `suggestedPar`, `cost`, `packSize`, `purchaseUnit`, `supplierId` |
| `PurchaseOrder` | has `draft → sent → partial → received → cancelled`, per-line `orderedQty`/`receivedQty`/`unitCost`, `paymentStatus`, `paidExpenseId` |
| WhatsApp | `server/src/services/whatsapp.service.js` exists and is live for Sip & Kush |
| Brain | `/brain/reorder` and `/brain/inventory-alerts` endpoints exist |
| Cost history | `costHistory[].source` already includes `'purchase_order'` (added in Slice 3) |

### 4.2 The one new idea: a reorder suggestion

```
projected at lead time  =  stock − (average daily usage × leadTimeDays)
suggest when            =  projected < par
suggested quantity      =  round up to whole purchase units, to reach par + one lead time of cover
```

Average daily usage comes from `consumption` ledger rows over the trailing 30 days — the same source Slice 4's cadence seeding uses, so the two agree by construction rather than by coincidence.

**Rounding to whole purchase units matters.** `Ingredient.packSize` and `purchaseUnit` already describe "a 9.6 kg sack". Suggesting 7.3 kg of something sold in sacks is a suggestion an owner has to redo by hand, and one they will stop reading.

### 4.3 The flow

```
Low stock detected
        ↓
Draft PO per supplier          ← grouped by Ingredient.supplierId
        ↓
Owner reviews and edits         ← quantities, prices, anything
        ↓
Send                            ← WhatsApp to Supplier.phone, or share a PDF
        ↓
Awaiting delivery               ← owner sets expected date from the vendor's reply
        ↓
Receive                         ← line by line: full / short / over / damaged
        ↓
Stock moves + price recorded    ← applyStockChange + costHistory
```

**Grouped by supplier, one draft each.** An owner orders from a vendor, not from an ingredient. Five low ingredients from one supplier is one message, not five.

### 4.4 Receiving is where the value lands

Receiving is the same act as recording stock and price, and it must be one screen:

- Each line pre-filled with what was ordered; tap once if it all arrived.
- Short, over and damaged are first-class, because they are normal. A short delivery sets `receivedQty` below `orderedQty` and leaves the PO `partial`.
- Stock moves through `applyStockChange` with `referenceType: 'purchase_order'` — never a direct write.
- A changed price updates `cost` and appends a `costHistory` row with `source: 'purchase_order'`, so "why did our food cost move" has an answer.

**This also closes a Slice 3 debt.** PO receive currently *refuses* on a v2 outlet (409), because v2 had no purchasing. That refusal is why 9 Teas and K-Town cannot be cut over. Part B removes the blocker.

### 4.5 Sending, honestly

The vendor is a person with a phone, not an API. Sending means a WhatsApp message with the order as text plus a PDF, to `Supplier.phone`, using the WhatsApp service that already exists. Email is the fallback where `Supplier.email` is set and phone is not. Where neither is set, the owner gets a share sheet and sends it themselves — which is exactly what they do today, minus the typing.

There is no vendor confirmation callback. The vendor replies on WhatsApp like a human; the owner taps "confirmed" and sets the expected date. See §9.

---

## 5. What this changes for a cutover

Both parts remove cutover blockers, which is the main argument for doing them before Slice 7:

| Blocker | Removed by |
|---|---|
| Radhe Desserts' 36 conditioned packaging rules cannot migrate | Part A |
| PO receive refuses on a v2 outlet, so 9 Teas and K-Town cannot cut over | Part B |
| Quick purchase from an Expense refuses on a v2 outlet | Part B |

After both, the only outlets that still cannot move are ones with something genuinely unmigratable, and the migration will name it.

---

## 6. Where this lands in the slice sequence

Slices 1–3 are built; Slice 4 is planned. The insertion:

| # | Slice | State |
|---|---|---|
| 1 | Foundation | done |
| 2 | Deduction correctness | done |
| 3 | Stock screen | built, on branch |
| 4 | Daily register | planned |
| **4.5** | **Rule conditions — model, engine, migration** | **new, Part A server half** |
| 5 | Recipes & mixes — one editor, with conditions and per-variant | **absorbs Part A's UI half** |
| **6** | **Purchasing & vendors** | **new, Part B** |
| 7 | Reports | was 6 |
| 8 | Retire | was 7 |

**Why Part A splits across 4.5 and 5.** The model and engine change is small, independently testable, and unblocks Radhe immediately — it should not wait for an editor. But shipping a field no screen can set is not "smooth and easy", so the editor half belongs with the recipes screen it lives in. Slice 4.5 is deliberately a half-slice: no UI, no user-visible change.

**Why Part B is 6, not 7.** Reports read what purchasing writes, so building reports
first means building them twice. An earlier draft of this table numbered Purchasing 7 and
left Reports at 6, which contradicted this very sentence; the owner confirmed purchasing
goes first (2026-08-18) and the table above is now the one that holds.

---

## 7. Data model changes, in full

**`recipes_v2.lines[]`** — one new sub-document, both fields nullable:

```js
when: {
  orderType: { type: String, enum: ['dine_in', 'delivery', 'counter', null], default: null },
  variantKey: { type: String, default: null },
}
```

Note there is no `takeaway` value: `Order.orderType` is `dine_in | delivery | counter`, and takeaway is `counter`. The editor labels it in the words staff use; the stored value stays `counter`.

**`purchaseorders_v2`** — the collection the original spec §7 already reserves. Same shape as `PurchaseOrder`, with `ingredientId` pointing at `ingredients_v2` and two additions:

```js
source: { type: String, enum: ['manual', 'suggested'], default: 'manual' },
sentVia: { type: String, enum: ['whatsapp', 'email', 'manual', null], default: null },
```

`source` exists so the suggestion engine can be measured — if owners edit every suggested quantity, the heuristic is wrong and should be visible as wrong.

**No change** to `Supplier`, `Ingredient` or `StockLog`.

---

## 8. Testing

- **Conditions:** a line with `when.orderType: 'counter'` fires on a counter order and not on a dine-in one; the same for `variantKey`; an unconditioned line fires for both. The golden-order test from Slice 2 gains a conditioned line.
- **The inert-rule trap:** saving a `when.variantKey` on a `bill` or `order_type` scoped line is rejected by the API, with a test asserting the rejection rather than the save.
- **Migration:** a `PackagingRule` with `variantMatch` migrates to a line with `when.variantKey` and stops appearing in `flagged`. A fixture shaped like Radhe's 36 rules migrates whole.
- **The invariant** `Ingredient.stock === Σ(StockLog.quantity)` is asserted after every purchasing operation, as everywhere else.
- **Receiving:** short, over and exact deliveries each land the right `receivedQty`, the right stock movement and the right PO status; a price change writes exactly one `costHistory` row and an unchanged price writes none.
- **Suggestions:** an ingredient above par suggests nothing; one below par after lead time suggests a whole number of purchase units; an ingredient with no supplier appears in a draft nobody can send, and is surfaced rather than hidden.

---

## 9. Assumptions I made, which need confirming

I wrote these rather than stall. Each is a product decision, and each is cheap to change now and expensive later.

1. **Vendors get no login and no portal.** ✅ **CONFIRMED by the owner, 2026-08-18.** They receive a WhatsApp message and reply like a person. A portal is a much larger build and a much worse adoption bet — an Indian supplier will read a WhatsApp message and will not create an account.
2. **Nothing is ever auto-sent.** ✅ **CONFIRMED 2026-09-24.** The system prepares a draft; a human taps send. Auto-sending an order that commits money to a third party is the kind of thing that goes wrong once and permanently destroys trust in the feature.
3. **No standing or scheduled orders** ✅ **CONFIRMED 2026-09-24.** in this pass. If an owner orders the same thing every Tuesday, that is a repeat-last-order button, not a scheduler.
4. **Conditions are order type and variant only.** ✅ **CONFIRMED 2026-09-24.** Not time of day, not day of week, not season. Those are real cases and none of them has been asked for; adding them later is additive.
5. **Receiving does not require an invoice photo.** ✅ **CONFIRMED 2026-09-24.** Optional at most, and out of scope here.

#1 was confirmed by the owner on 2026-08-18. #2–#5 were confirmed on 2026-09-24, when Slice 6 was planned.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Conditions become a matrix nobody fills in | Default to none; the field appears only when asked for; never a grid |
| A `when.variantKey` on a bill-scope line silently never fires | Rejected by the API and by the editor, with a test |
| Radhe's rules migrate but over-deduct because a condition was dropped | The migration converts conditions or keeps refusing — it never migrates a conditioned rule as unconditional |
| Suggested quantities are wrong and get edited every time | `source: 'suggested'` makes the edit rate measurable |
| WhatsApp send fails silently, and an owner believes an order went out | Send failures set `sentVia: null`, leave the PO `draft`, and surface — a PO is never marked `sent` on an unconfirmed send |
| Purchasing lands before Reports and the two disagree | Reports are Slice 6 and read the same ledger rows purchasing writes; there is no second source |
