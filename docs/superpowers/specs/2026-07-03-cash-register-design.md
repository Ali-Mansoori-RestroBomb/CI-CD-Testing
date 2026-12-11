# Cash Register — Design Spec

**Date:** 2026-07-03
**Status:** Approved (brainstorming) — pending implementation plan
**Scope:** One-stop daily operations screen ("Cash Register") for Indian cafe/restaurant owners: open drawer → run the day (sales + expenses + withdrawals + stock, all automated) → count & close. Reports (Z-report history) stay separate.

---

## 1. Principle — one source of truth (bidirectional by construction)

Every cash movement is already one of two records:
- **`Order`** — a sale coming in.
- **`Expense`** — money out or in (`type: expense | withdrawal | deposit`, incl. stock-purchase rows with `inventoryItems`, and cash Purchase-Order payments).

The Cash Register **stores nothing of its own** except the drawer's own state (opening float, open/closed, closing denomination count, saved Z-report). Its live view is a **read aggregation** over Orders + the Expense ledger for the currently-open drawer window (`openedAt → now`).

Consequence: adding/editing/voiding a cash movement **anywhere** (Expenses page, Inventory stock-purchase, PO receive, or the Cash Register's own quick-add) reflects in the drawer instantly, and vice-versa. There is no second copy to keep in sync.

---

## 2. Data model changes

### `ShiftReport` (extend — non-breaking)
- Add `status: 'open' | 'closed'` (default `'closed'`; existing rows are historical closed reports).
- Reuse existing: `openingFloat`, `openedAt/By/ByName`, `closedAt/By/ByName`, `denominations[]`, `paymentSummary`, `totalOrders`, `totalRevenue`, `cancelledOrders`, `cancelledAmount`, `notes`.
- **Invariant:** at most one `status: 'open'` ShiftReport per restaurant. Enforced by a partial unique index `{ restaurantId: 1 }` where `status: 'open'`, plus a guarded `findOneAndUpdate` on open.

### `Expense` (extend)
- Add optional `poId: ObjectId(ref PurchaseOrder)` — set when the expense is a cash Purchase-Order payment (links the drawer line back to its PO).

### `PurchaseOrder` (extend)
- Add `paymentStatus: 'unpaid' | 'paid'` (default `'unpaid'`).
- Add `paidExpenseId: ObjectId(ref Expense)` — set when a cash payment expense is created for this PO.

---

## 3. Endpoints

Base: `/api/v1/restaurants/:rid` (existing shift routes, gated `shiftReports` plan feature).

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/shifts/open` | owner/manager | Open the drawer. Body `{ openingFloat }`. `openingFloat` pre-fills client-side from the last closed report's counted actual (carry-over). **409** if a shift is already open. Creates `ShiftReport{ status:'open', openingFloat, openedAt, openedBy }`. |
| `GET` | `/shifts/current` | owner/manager/cashier | Live payload for the open drawer (see §3.1). Returns `{ open: false, lastClose }` when closed (for carry-over float + yesterday summary). |
| `POST` | `/shifts/close` | owner/manager | **Existing, extended.** Body `{ actualCash?, denominations?[], notes? }`. Closes the currently-open shift (window = its `openedAt → now`), computes variance, sets `status:'closed'`, writes the Z-report snapshot. Backward-compatible: still accepts `openingFloat`/`openedAt` when no open shift exists (legacy ad-hoc close). |
| `GET` | `/shifts` | reports roles | History list (existing). |
| `GET` | `/shifts/:id` | reports roles | Z-report detail (existing). |
| `POST` | `/inventory/purchase-orders/:poId/receive` | owner/manager | **Existing, extended.** Body gains `{ paymentMode?, expenseCategoryId? }`. When `paymentMode === 'cash'`, create a linked cash `Expense` (`type:'expense'`, category = given or a Raw-Material default, `supplierId` from PO, `amount = PO.totalAmount`, `poId`), and set PO `paymentStatus:'paid'`, `paidExpenseId`. Other/absent → no cash expense (credit). |

### 3.1 `GET /shifts/current` payload
```jsonc
{
  "open": true,
  "shiftId": "…",
  "openedAt": "…", "openedByName": "Ramesh",
  "openingFloat": 2000,
  "cash": {
    "sales": 8450,                 // orders in window, paymentMethod cash/manual
    "deposits": 0,                 // Expense type=deposit, cash, approved, not voided
    "expenses": 1200,              // Expense type=expense, cash, …
    "withdrawals": 500,            // Expense type=withdrawal, cash, …
    "expected": 8750               // float + sales + deposits − expenses − withdrawals
  },
  "digital": { "upi": 4200, "card": 1100, "online": 0 },
  "entries": [                     // line items for the "today" list (cash only)
    { "id":"…","kind":"expense","label":"Vegetables","amount":600,"at":"…","poId":null },
    { "id":"…","kind":"withdrawal","label":"Owner (personal)","amount":500,"at":"…" },
    { "id":"…","kind":"expense","label":"PO #142 (cash)","amount":900,"at":"…","poId":"…" }
  ],
  "creditPOs": [                   // non-cash notes: stock received, unpaid
    { "poId":"…","supplierName":"Metro","amount":1500,"receivedAt":"…" }
  ],
  "orders": { "count": 84, "revenue": 14850 }
}
```

Cash-sales definition: `Order.paymentMethod ∈ {cash, manual}` (manual folds into cash, matching the Today's-Report convention), excluding `status: cancelled`, in the window.

---

## 4. The screen — `Cash Register`

Route `/cash-register`. New **top-level sidebar item** (icon: cash/wallet, Heroicons/Lucide-style inline SVG), placed near Dashboard / Fast POS. Visible to owner/manager/cashier; open/close actions gated to owner/manager. Plan-gated on `shiftReports` (same as today).

### 4.1 Visual system (from ui-ux-pro-max: "Data-Dense Dashboard")
- **Style:** KPI/summary cards, minimal padding, scannable grid — reuse existing `Card`, `Button`, `Input`, `StatCard`.
- **Numbers:** all ₹ amounts use **tabular figures** (`tabular-nums`) and right-align in the drawer math so columns line up and don't shift on update.
- **Status color semantics** (variance & signs), **always icon + text, never color alone**:
  - Positive / over / matched → green (`text-green-600`, up/check icon).
  - Short / negative → red (`text-red-600`, down/alert icon).
  - Small tolerance band (|variance| ≤ ₹50, a fixed constant in v1 — not a setting) → amber "close enough" note.
- **Touch:** every control ≥ 44×44px (counter tablet use); steppers and numpad keys generously sized; `cursor-pointer`, visible focus rings, 150–300ms transitions; `prefers-reduced-motion` respected.
- **Currency/format:** `₹` + `toLocaleString('en-IN')` (Indian grouping: 1,00,000).

### 4.2 State A — Drawer closed
- Centered card, single **primary CTA "Open drawer"** (one primary action per screen).
- Opening-float `Input` (number, `inputMode="decimal"`) **pre-filled** with last close's counted cash (carry-over); helper text "Carried from last close".
- Below: a slim read-only strip "Yesterday: sales ₹X · variance ±₹Y" linking to Reports → Day Close.

### 4.3 State B — Drawer open (all-day working screen)
Two-column on desktop/tablet-landscape, single-column stacked on narrow:

- **Cash Drawer card** (primary, left): the running ledger, tabular, right-aligned:
  ```
  Opening float          ₹ 2,000
  + Cash sales           ₹ 8,450
  + Deposits             ₹     0
  − Expenses             ₹ 1,200   ▸ (expand → line items)
  − Personal use         ₹   500   ▸
  ───────────────────────────────
  Expected in drawer     ₹ 8,750   (bold, largest)
  ```
  `▸` uses **progressive disclosure** (expand/collapse the expense / withdrawal line items inline).
- **Digital payments card** (secondary, right): UPI / Card / Online + total, labelled "Not in drawer" so it's never confused with cash. Informational only.
- **Quick Add cluster** (right, under digital): three big buttons — **`+ Expense`**, **`+ Personal use`**, **`+ Stock purchase`** — each opens a bottom-sheet (§4.5).
- **Today's entries list** (full width, below): live, newest first, each row = icon + label + amount + time + a **void** affordance (trash icon, `aria-label`). Void asks for confirmation (destructive-action confirm) and calls the existing expense-void (which reverses stock for stock-purchases).
- **Credit-PO notes**: greyed rows "Stock received, unpaid — Metro ₹1,500" — visually distinct (muted, no minus), never part of the cash total.
- Header shows "Drawer open since 9:12 AM · Ramesh" and a secondary **"Count & close"** button (top-right).

### 4.4 State C — Count & close (sheet or full card)
- **Denomination counter:** rows for ₹500 / 200 / 100 / 50 / 20 / 10 / coins. Each row = denomination label + a stepper/number input (`count`) → row subtotal (`note × count`, tabular). Auto-sums to **Counted total**.
  - Fallback: a single "Counted cash" field for users who don't want to count note-by-note (either path yields `actualCash`).
- Live compare against **Expected** → **Variance** (green/amber/red with icon + label "Short ₹50" / "Over ₹20" / "Tallies").
- Optional `notes`. **Primary CTA "Close day"** → confirmation → `POST /shifts/close { actualCash, denominations, notes }` → success toast → returns to State A with float carried over.

### 4.5 Quick-add bottom-sheet (Expense / Personal use / Stock purchase)
- Slides up from its trigger (modal-motion), **40–60% scrim**, swipe-down / X to dismiss, confirm-on-dismiss only if data entered.
- **Compact, low-typing:**
  - **Amount** — large field, `inputMode="decimal"`, autofocus.
  - **Category chips** (Expense only) — Vegetables · Milk · Bread · Gas · Tea/Coffee · Repairs · Other (from the seeded cogs categories + the outlet's own; "Other" reveals the full category select). Single-tap select.
  - **Vendor** (Expense/Stock) — the `VendorPicker` we shipped (existing suppliers + create-new inline).
  - **Stock purchase** adds ingredient rows (ingredient select · qty in its unit · amount) — reuses the `RecordExpenseForm` stock-mode logic; total = sum.
  - **Personal use** — amount + optional "who/what" note only.
- Payment mode fixed to **cash** in this sheet (it's the drawer). One **primary CTA "Add"**; on success the sheet closes, a toast confirms, and the drawer totals + entries list update immediately.

Implementation note: the sheet reuses the already-built expense/stock-purchase/vendor logic rather than duplicating forms — the Cash Register is a thin, counter-optimized shell over the same `createExpense` API.

---

## 5. Reports (separate)
`Reports → Day Close` (the existing `ShiftReportsPage`) becomes **read-only history**: the Z-report list, per-report detail (cash expected/actual/variance, denominations, digital totals, expenses/withdrawals/deposits breakdown), and variance trend. Its inline close form is **removed** — closing now lives only in the Cash Register. P&L / GST unchanged.

---

## 6. Automation summary
Automatic: carry-over opening float · cash sales (orders) · expenses / withdrawals / deposits / stock / PO-cash (ledger) · expected cash · digital totals · variance · Z-report snapshot. **Only manual step: counting the physical drawer** at close.

---

## 7. Edge cases & guardrails
- One drawer per day (409 on double-open; partial unique index backs it).
- Open/close = owner/manager; view + quick-add = owner/manager/cashier.
- Close window = the open shift's `openedAt → now` (no timezone/business-day math needed).
- Expenses voided **after** a shift closes do **not** retro-change the saved Z-report (snapshot is immutable); they affect only the current open drawer.
- Only **cash** is reconciled; UPI/card/online are shown but not counted.
- Credit POs never touch the cash total (shown as muted notes); settling them later is a normal cash expense.
- No separate accounts-payable module (YAGNI).
- Missing/legacy data: restaurants with old closed ShiftReports still list fine (`status` defaults `closed`).

---

## 8. Testing
- **Server:** open→ (sales + cash expense + withdrawal + cash-PO) → close → assert `expected = float + sales + deposits − expenses − withdrawals`, `variance = actual − expected`; denomination sum = actualCash; double-open → 409; carry-over float from last close; PO cash-receive creates a linked expense + flips `paymentStatus`; credit PO creates no expense and is excluded from cash; Z-report immutable after a later void.
- **Client:** drawer math renders from `/shifts/current`; quick-add expense/withdrawal/stock updates totals + entries; denomination counter auto-sums + variance color/label; void confirmation; state transitions A→B→C→A; plan-gate + role-gate; tabular alignment; empty/loading (skeleton) states.

---

## 9. Out of scope (future)
Multiple shifts per day; per-cashier drawers; UPI/card reconciliation; accounts-payable / supplier statements; multi-currency.
