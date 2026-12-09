# Fast POS Mobile Sheets — Implementation Plan (Phase 2 of the premium redesign)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax. Apply the **ui-ux-pro-max** premium tokens (see Global Constraints).

**Goal:** Premium mobile finish for the **running-order sheet** and **settle sheet** — matching the Phase-1 spot-map look — **mobile only; desktop/tablet unchanged.**

**Architecture:** Both are already responsive: `RunningOrderSheet` and `SettleSheet` render as a **bottom sheet below `sm` (640px)** and a **centered modal at `sm`+** (`fixed inset-0 flex items-end sm:items-center sm:justify-center`). The desktop/tablet path is the `sm:` branch — leave it exactly as-is. Premium styling is scoped to **`max-sm:`** utilities (below 640px) so the `sm+` modal is byte-for-byte unchanged. No behaviour/functionality changes — only presentation.

**Tech Stack:** React + Tailwind. Tests: local `./node_modules/.bin/vitest`. Compile check: esbuild (as in Phase 1). Live verify on Sip & Kush (dev server; **view/close settle without settling** — no data change).

## Global Constraints

- **Desktop/tablet (`sm`+) unchanged.** Scope every premium change to `max-sm:` (or add mobile-only classes that no-op at `sm`+). The `sm:items-center sm:max-w-sm sm:rounded-2xl` modal path stays identical.
- **No functional change.** Item −/＋/× (`updateQty`), Add items/Bill/Transfer/Merge/Cancel order, Discount/Add-customer, Cash/UPI/Card/Split (+rows+balance), Print bill (no payment)/Settle/Settle & print bill/Settle & e-bill, GST/discount/round-off bill-break — all exactly as today.
- **Premium tokens (max-sm):** soft layered shadow, `rounded-t-3xl` sheet, grab handle, warm section tints, **tabular tight numerals** on ₹, refined item rows, gradient primary CTA (`Settle & print bill`), ≥44px targets, SVG only, ≤200ms motion, `motion-reduce` safe. Match Phase-1 palette (Free `#16a34a` / Making `#d97706` / status). No emoji.
- Live POS component — build behind `max-sm:`, confirm the `sm+` modal is untouched before merge. No origin push / merge without explicit OK.

---

## File Structure

- Modify: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx` — main sheet container + header + item rows + action buttons (`max-sm:` premium). The `CancelModal` sub-dialog (top of file) gets a light `max-sm:` pass too.
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx` — sheet container + Discount/Add-customer buttons + bill-break rows + Total + payment tiles + Split rows + footer action buttons (`max-sm:` premium).

---

## Task 1: RunningOrderSheet — premium mobile

**Files:** `client/src/pages/owner/spotmap/RunningOrderSheet.jsx`

Reference (live, image #12/#13): header "Spot N" + MAKING pill + close; item rows `1 × Cappuccino  ₹180  − ＋ ×`; **Total ₹500**; actions **Add items · Bill · Transfer · Merge**; **Cancel order** (+ restore-inventory note); Transfer → "MOVE TO FREE TABLE" list + Confirm/Cancel.

- [ ] **Step 1: Sheet container (max-sm premium)** — on the main sheet wrapper (`bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl`), add `max-sm:rounded-t-3xl max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]` and a grab handle at the top (`<div className="sm:hidden mx-auto mb-3 h-1.5 w-10 rounded-full bg-gray-200" />`). Header: keep title/status pill; give the status pill the warm Making tint on mobile.
- [ ] **Step 2: Item rows** — tabular ₹ (`tabular-nums tracking-tight`), larger touch −/＋/× on mobile (`max-sm:h-10 max-sm:w-10`), softer row dividers.
- [ ] **Step 3: Total + action buttons** — Total row: big tabular ₹. Buttons **Add items / Bill / Transfer / Merge**: on mobile, premium finish (soft shadow, `rounded-2xl`, ≥48px); keep the exact labels, icons, handlers, and the amber Transfer / purple Merge accents. **Cancel order** stays a red text link with its note.
- [ ] **Step 4: Transfer panel** — the "MOVE TO FREE TABLE" list rows get `max-sm:` premium card styling + a hidden scrollbar; Confirm/Cancel buttons premium on mobile.
- [ ] **Step 5: Compile (esbuild) + live verify** — open a running spot on Sip & Kush at phone width: item −/＋/× works, Add items/Bill/Transfer/Merge/Cancel intact; at ≥640px the modal is unchanged.
- [ ] **Step 6: Commit** — `feat(spotmap): premium mobile RunningOrderSheet (max-sm), desktop modal unchanged`.

---

## Task 2: SettleSheet — premium mobile (full bill break)

**Files:** `client/src/pages/owner/spotmap/SettleSheet.jsx`

Reference (live, image #14): **＋ Discount** / **＋ Add customer details**; bill lines → **Subtotal** → (Discount / GST / Round-off when applied) → **Total**; **PAYMENT** Cash/UPI/Card/Split (Split → rows + balance; UPI → QR); **Print bill (no payment)** / **Settle** / **Settle & print bill** / **Settle & e-bill**.

- [ ] **Step 1: Sheet container** — same `max-sm:rounded-t-3xl` + grab handle + safe-area bottom padding as Task 1. Sticky header (title + close).
- [ ] **Step 2: Discount / Add-customer buttons** — `max-sm:` premium chips (soft shadow, rounded-2xl), keep green/blue semantics + exact behaviour (discount presets/custom ₹%; add-customer panel).
- [ ] **Step 3: Bill break** — item lines + Subtotal + Discount/GST/Round-off + **Total** with tabular numerals, tight tracking, dashed subtotal divider; struck-through pre-discount total when discounted. No line removed — all conditional lines render exactly when they do today.
- [ ] **Step 4: Payment** — Cash/UPI/Card/Split as premium tiles on mobile (≥50px, soft shadow, selected = blue ring); Split allocation rows + **Add row** + live balance premium; UPI QR block premium. Keep all handlers.
- [ ] **Step 5: Footer actions** — Print bill (no payment) · Settle · **Settle & print bill** (gradient green primary) · Settle & e-bill — premium on mobile, exact labels/handlers, safe-area aware.
- [ ] **Step 6: Compile + live verify (no settle)** — open Bill on a running spot; confirm bill-break, discount, split, all four actions present; **close via X without settling**; ≥640px modal unchanged.
- [ ] **Step 7: Commit** — `feat(spotmap): premium mobile SettleSheet with full bill break (max-sm)`.

---

## Final verification

- [ ] esbuild clean on both files; spotmap unit suite unchanged (pre-existing IndexedDB/happy-dom failures aside).
- [ ] **Desktop/tablet parity:** at ≥640px both sheets render as today's centered modal.
- [ ] Live mobile smoke on Sip & Kush: running sheet (items/actions/transfer) + settle (bill break/discount/split/actions), closing settle without settling.
- [ ] superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — no origin push / merge without explicit OK.
