# Supplier credit (udhaar) and purchase ledger — design

**Date:** 2026-10-07
**Status:** approved in chat, awaiting written-spec review
**Asked by:** 9 Teas Cafe (4-outlet chain) — requirements sheet items #1, #2, #3, #19
**Out of scope:** #18 cash envelope (meaning not yet confirmed), #7 central purchasing, purchase orders in the ledger

## 1. Why

9 Teas records every stock purchase as an **expense with items** (≈1,360 such expenses on prod, July–October 2026) and buys a lot on **credit**: 166 credit expenses worth ≈₹1.65 lakh, 150 of them linked to a supplier (largest: Vasundhra ≈₹41.9k, SES Trading ≈₹33.7k, Hyperpure ≈₹28k). Today a credit expense has no paid / unpaid state, so nobody can see what is owed, record paying it, or see what paying it does to cash. They also want one downloadable ledger of what was bought, at what price.

What they asked for, in their words (sheet):

- #1 Purchase stock history maintained in the system.
- #2 Credit payment status Paid / Unpaid / Part Paid; approval for credit (udhaar) entries.
- #3 Ledger with item name, quantity, per-ingredient price; download daily / weekly / monthly.
- #19 How a credit expense is settled and how its effect shows.

## 2. Decisions taken in chat

| Question | Answer |
|---|---|
| How are suppliers paid? | **Both** — usually a lump sum against the running balance, sometimes a specific bill. |
| Who approves credit entries? | **Every credit entry needs approval, any amount.** Approvers: the outlet owner **or manager**, OR anyone in the chain with `finance:approve`, from the existing chain approvals queue. An entry the **owner** makes is approved at once (they are the approver). |
| Who pays? | **Both** — an outlet pays its own dues, or head office pays one amount covering several outlets. |
| Approach | Separate **SupplierPayment** records allocated to credit bills. A payment is a movement of money, never a second expense. |

## 3. Concepts

- **Credit bill** — an existing `Expense` with `type: 'expense'` and `paymentMode: 'credit'`. No new collection. Stock on it is added when it is recorded, exactly as today; approval concerns the debt, not the goods.
- **Supplier payment** — new. Money paid to a supplier, by an outlet or by head office, applied to one or more credit bills. Leftover money is an **advance** held against that supplier.
- **Chain supplier** — new. A chain-level supplier that links the same real supplier's records at several outlets (outlet suppliers are per restaurant today, with no phone/GSTIN to match on). Linking is deliberate; the screen only suggests links by matching names, because generic names ("local vendor" exists at three outlets) are different people.

## 4. Data

### 4.1 `Expense` (existing) — additions

```
credit: {
  paidAmount: Number,       // sum of live allocations to this bill, default 0
  status: 'unpaid' | 'part_paid' | 'paid',
}
```

- Present only when `paymentMode === 'credit'` and `type === 'expense'`.
- **Server-maintained only.** Recomputed from live allocations whenever a payment is created or voided, or the bill is edited, voided or rejected. Never accepted from a request body.
- `status`: `paid` when `paidAmount >= amount` (to the paisa), `part_paid` when `0 < paidAmount < amount`, else `unpaid`.
- Existing 166 credit bills start `unpaid` (read as unpaid when the field is absent — no migration needed; a backfill script may set it explicitly).
- **Supplier required for credit.** Creating a credit expense without `supplierId` is refused (400) once the feature is on for the outlet. Existing bills without a supplier stay valid and show under "No supplier" so the due is not hidden.

**Approval change (credit only):** in `createExpense`, a credit expense recorded by anyone other than the owner is `pending` regardless of `settings.expenses.approvalThreshold`. Non-credit expenses keep today's threshold rule.

**Approvers:** the outlet approve/reject routes (`POST /:rid/expenses/:id/approve|reject`) accept **owner or manager** for credit bills; non-credit bills stay owner-only as today. The chain queue (`GET /group/finance/approvals`, `POST /group/finance/approvals/:rid/:expenseId`) already lists every pending expense across branches and is gated by `finance:approve`; it gains a `isCredit` flag per row for the "Credit" tag.

**Edits / void / reject of a credit bill:**
- Editing `amount` below its `paidAmount` → the excess is released from that bill to the supplier's advance (allocation reduced, released amount recorded on the payment as unallocated).
- Voiding or rejecting a credit bill → all its allocations are released to advance. The bill leaves supplier dues.
- A pending (not yet approved) credit bill counts toward dues and can be paid; it is shown as "awaiting approval". (Paying a bill that is later rejected releases the money to advance, as above.)

### 4.2 `SupplierPayment` (new collection)

```
{
  groupId:        ObjectId | null,     // set for a head-office payment
  restaurantId:   ObjectId | null,     // set for an outlet payment (exactly one of the two)
  chainSupplierId: ObjectId | null,    // head-office payments
  supplierId:     ObjectId | null,     // outlet payments (outlet Supplier)
  amount:         Number (> 0),
  paidAt:         Date,                // when money left; may be back-dated for past payments
  mode:           'cash' | 'upi' | 'bank' | 'card',
  cashSource:     'drawer' | 'reserve' // only for an outlet cash payment, default 'drawer'
  allocations: [{
    restaurantId: ObjectId,
    expenseId:    ObjectId,            // a credit bill
    amount:       Number (> 0),
  }],
  unallocated:    Number,              // amount - sum(allocations) = advance
  note, receiptUrl,
  recordedBy: { userId, name, role, via: 'outlet' | 'chain' },
  voided: { isVoided, by, byName, at, reason },
  timestamps
}
```

Rules:
- `sum(allocations.amount) + unallocated === amount`. An allocation never exceeds that bill's remaining due at the moment it is written.
- **Outlet payment:** may only allocate to that outlet's bills for that `supplierId`.
- **Head-office payment:** may allocate to bills at any outlet whose supplier is linked to `chainSupplierId`.
- **Default allocation** is oldest bill first (by `occurredAt`, then `_id`) across the payment's scope; the request may instead name bills and amounts explicitly. The server re-validates every allocation against current dues.
- **Concurrency:** allocations are written with a conditional update on each bill (`credit.paidAmount + amount <= amount`); a bill that changed underneath fails the whole payment with 409 and nothing is written (transaction where available, otherwise compensate).
- **Advance use:** a later payment, or an explicit "apply advance" action, can allocate unallocated money from an earlier payment to new bills (the earlier payment's allocations grow, `unallocated` shrinks).
- **Void, never delete.** Voiding removes its allocations from bills (recomputing their `credit`). Voiding is owner/manager at an outlet, `finance:approve` at chain.

### 4.3 `ChainSupplier` (new collection)

```
{ groupId, name, links: [{ restaurantId, supplierId }], isActive, createdBy, timestamps }
```

- An outlet supplier belongs to at most one chain supplier (unique on `links.supplierId` within the group).
- Only branches of the group can be linked.
- Unlinking is allowed; past head-office payments keep their allocations.

## 5. Screens

### 5.1 Outlet — Expenses page (`client/src/pages/owner/expenses/`)

Tabs today: Record / Ledger / Approvals. Changes:

- **Record:** choosing Credit makes Supplier required. After saving a non-owner credit entry: "Saved — waiting for approval".
- **Ledger:** credit bills show a status pill (Unpaid / Part paid / Paid, plus "Awaiting approval"). Supplier payments appear as their own rows ("Paid Vasundhra ₹20,000 · cash") and are **excluded** from expense totals.
- **Approvals:** credit entries carry a "Credit" tag. Visible to owner **and manager** (managers see and act on credit entries only).
- **New tab — Suppliers:**
  - List: supplier, amount due, oldest unpaid date, advance. Sorted by amount due. Includes a "No supplier" row for old credit bills without one.
  - Supplier account: statement (bills and payments by date, running balance), each bill's status.
  - **Pay** sheet: amount, date, mode (Cash from drawer / Cash from reserve / UPI / Bank / Card), note, receipt photo. Shows the bills it will clear (oldest first); bills can be ticked/unticked and amounts edited. Shows the advance that will remain.
  - **Download statement**: PDF and Excel for a chosen period.
- **New view — Purchases** (see §7).

### 5.2 Chain console — Finance (`client/src/pages/group/GroupFinance.jsx`)

Tabs today: P&L / GST / Cash / Approvals / Targets. Changes:

- **Approvals:** "Credit" tag on credit rows.
- **New tab — Suppliers:**
  - Chain suppliers with total due and per-outlet split.
  - **Link suppliers:** create a chain supplier, tick outlet suppliers to link; suggestions where names match (case/space-insensitive), never auto-linked.
  - **Pay from head office:** same Pay sheet across linked outlets.
  - Statement download per chain supplier.
  - "Not linked" section: outlet suppliers with dues that belong to no chain supplier, grouped by outlet.
- **New tab — Purchases** (see §7).
- **Cash tab:** adds "Paid to suppliers (head office)".

### 5.3 Permissions

- Outlet: record a credit purchase or a supplier payment — anyone with expense access (`requireExpenseAccess`, as recording an expense today). Approve/reject credit — owner or manager. Void a payment — owner or manager.
- Chain: view Suppliers / Purchases — `finance`. Pay from head office, link suppliers, void a head-office payment, approve — `finance:approve`.
- The new chain paths are registered under the existing `finance` module key (no new top-level segment; see the `moduleForPath` note in CLAUDE.md).

## 6. Effect on money

**Rule:** a supplier payment is a movement of money. It changes cash/bank balances and supplier dues; it is **never** an expense and never touches P&L, expense totals or GST.

| Payment | Effect |
|---|---|
| Outlet, cash from drawer | Reduces that business day's **expected drawer cash**, like a cash expense. Shown as "Paid to suppliers". |
| Outlet, cash from reserve | Drawer untouched; reduces **total cash in hand**, like a reserve cash expense. |
| UPI / bank / card | No cash effect. |
| Head office (any mode) | No outlet drawer effect. Shown in chain Cash as "Paid to suppliers (head office)". |

These cash computations each add up cash independently today and **must all** count outlet cash supplier payments identically (each gets a test):

1. Drawer close expected cash — `server/src/services/drawerClose.service.js` (`buildCloseReportFields`).
2. Cash position / total cash in hand — `server/src/controllers/cashPosition.controller.js`.
3. Shift reports — `server/src/controllers/shift.controller.js`.
4. 9 Teas daily / extended cash report — `client/src/pages/owner/cash-register/DailyReport.jsx`, `dailyReportPdf.js`, and their server source.
5. Chain Cash tab — `server/src/controllers/groupFinance.controller.js` (`buildCashData`).
6. Cash register entries list — `client/src/pages/owner/cash-register/EntriesList.jsx` shows the payment as its own row.

**#19 in one line:** the day goods arrive on credit, P&L shows the cost and the supplier's due rises; the day 9 Teas pays, cash/bank falls and the due falls; the cost is never counted twice.

## 7. Purchase ledger (#1, #3)

A read-only view over existing stock-purchase expenses (`Expense.inventoryItems`), all payment modes.

- **Rows:** one per item line — date, outlet (chain view), supplier, item, quantity, unit, amount, **price per unit** (`amount / quantity`), payment mode, credit status for credit bills. Item name is the name stored on the line at purchase time.
- **Excludes** voided and rejected expenses. Pending ones are included and marked.
- **Filters:** Today / This week / This month / custom range (business-day boundaries, same as the rest of the expense screens), supplier, item, payment mode, outlet (chain).
- **Item summary** for the period: total quantity, total spend, average price, last price, and change vs the previous equal-length period.
- **Downloads** of the current filter: Excel (two sheets: lines, item summary) via the `xlsx` package already in the client; PDF via `jspdf` + `jspdf-autotable` (also already present). Note: jsPDF's default font has no ₹ glyph — use "Rs." in PDFs as the existing daily report PDF does.
- **Chain:** the same view across branches. Items are grouped across outlets **by ingredient name** (ingredients are not linked across outlets) and labelled "matched by name".
- **API:** `GET /:rid/expenses/purchases?from&to&supplierId&ingredientId&mode` (rows + summary) and `GET /group/finance/purchases?…&restaurantId`. Paginated rows; the summary is computed server-side over the whole filter. Downloads request the full filtered set (capped, with a clear message if over the cap).

## 8. API summary

Outlet (all under `/api/v1/restaurants/:rid`):
- `GET  /suppliers/dues` — suppliers with due, oldest unpaid, advance.
- `GET  /suppliers/:supplierId/statement?from&to` — bills + payments, running balance.
- `POST /supplier-payments` — create (body: supplierId, amount, paidAt, mode, cashSource, allocations? , note, receiptUrl). Returns the payment with resolved allocations.
- `POST /supplier-payments/preview` — same body, returns the allocation the server would make, writes nothing (the Pay sheet uses it).
- `POST /supplier-payments/:id/void`.
- `POST /supplier-payments/:id/apply-advance`.
- `GET  /expenses/purchases` — ledger (§7).

Chain (under `/api/v1/group`, `finance` module):
- `GET/POST/PATCH /finance/chain-suppliers` (+ `/suggestions`).
- `GET  /finance/suppliers/dues`, `GET /finance/chain-suppliers/:id/statement`.
- `POST /finance/supplier-payments` (+ `/preview`, `/:id/void`).
- `GET  /finance/purchases`.

All money arithmetic in **paise (integers)** server-side to avoid float drift in allocations; stored values stay rupees as elsewhere.

## 9. Rollout

- Per-outlet flag **`Restaurant.flags.supplierCredit`**, default `false`, rolled out with `set-store-flag.js` — Sip & Kush on the test DB first, then the four 9 Teas outlets. Chain screens show for a group when any branch has the flag.
- With the flag off, nothing changes: credit approval stays threshold-based, no Suppliers/Purchases tabs, cash computations unchanged (no payments exist).
- No migration required. Optional script `backfill-credit-status.mjs` (dry run by default) sets `credit.status: 'unpaid'` on existing credit bills for clarity.
- 9 Teas may record payments already made outside the app with past `paidAt` dates. A back-dated **cash-from-drawer** payment on a business day whose drawer is already closed is refused with a clear message ("That day's drawer is closed — record it as Cash from reserve, UPI or bank"), so a closed day never changes.

## 10. Testing

Server (node:test + mongodb-memory-server):
- Credit approval: non-owner credit at ₹10 → pending; owner credit → approved; non-credit below threshold → approved (unchanged); manager can approve credit, not non-credit.
- Allocation: lump sum oldest-first across bills; explicit allocation; over-allocation refused; leftover → advance; apply advance later.
- Status transitions unpaid → part_paid → paid, and back on void.
- Bill edited below paid / voided / rejected → excess released to advance.
- Head-office payment across two outlets via a chain supplier; refused for an unlinked supplier.
- Concurrency: two payments racing for the same last ₹ of a bill — one wins, the other 409s, totals never exceed the bill.
- Each of the six cash computations in §6 counts an outlet cash-from-drawer payment exactly once, a reserve payment only in cash in hand, and UPI/bank not at all; P&L and expense totals unchanged by any payment.
- Back-dated drawer payment on a closed day refused.
- Purchase ledger: price per unit, period comparison, voided/rejected excluded, chain name-matching.
- Flag off: every new route 404s; createExpense approval unchanged.

Client (vitest): Pay sheet allocation preview and editing; supplier statement running balance; status pills; Purchases filters and download trigger; chain link-suppliers suggestions are never pre-ticked.

## 11. Known limits

- Suppliers are matched across outlets only by deliberate linking; items across outlets only by name.
- No supplier credit limits, due dates or reminders in this version.
- Purchase orders received through inventory v2 are not in the ledger (9 Teas has 18).
- #18 cash envelope is a separate design once its meaning is confirmed.
