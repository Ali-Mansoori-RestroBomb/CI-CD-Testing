# Orders List Mobile — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Apply **ui-ux-pro-max** premium tokens. Steps use checkbox (`- [ ]`).

**Goal:** Declutter + premium the owner **Orders list** on mobile (`OrdersPage.jsx`) — kill the horizontal-scroll table (force cards), collapse the filter wall into a bottom sheet, drop the duplicate title/padding — **mobile only; desktop/tablet (md+) byte-for-byte unchanged.**

**Architecture:** `OrdersPage.jsx` renders its own header (`<h1>` + search + Table/Cards toggle), a summary, a pending-approval banner, a "Needs you now" action bar, type tabs, a filters row (5 selects), active-filter chips, then table OR card content, then pagination. On mobile the app shell (`MobileAppBar`) already shows the page title and `AppLayout` already gives a `px-4` gutter — so the page's own `min-h-screen px-8 py-8` + `<h1>` double up. We hide those on mobile, force the (already 1-col) card view, move the 5 selects into a reused `MobileSheet`, and premium-restyle the cards. All changes are `max-md:` / `md:hidden` gated; desktop keeps its table, toggle, and inline filter row.

**Tech Stack:** React + Tailwind. Reuse `client/src/components/mobile/MobileSheet.jsx`. Tests: local `./node_modules/.bin/vitest`. Compile: esbuild from `client/`. Live-verify on Sip & Kush (open/inspect only — no punch/settle on prod).

## Global Constraints

- **Desktop (`md`+) unchanged.** Every change is `max-md:` (shared elements) or `md:hidden` / `hidden md:*` (forked branches). Desktop table view, Table/Cards toggle, inline filter row, and header stay exactly as today.
- **Premium tokens (mobile):** warm canvas `#f6f6f4`, white soft-shadow cards (`shadow-[0_1px_2px_rgba(12,10,9,.05),0_12px_26px_-16px_rgba(12,10,9,.3)]`), `rounded-2xl`, tabular tight ₹ (`tabular-nums tracking-tight`), **blue accent `#2563eb` — no black**, spot-map chip style, ≥44px targets, safe-area aware.
- **Faithful:** same filters (date/status/payment/source/discounted), same actions (advance status, Settle/Pay, assign rider, self-order badge, ⋮ cancel, rounds/internal/dyno badges), same drawer + settle sheet + pending-approval banner. No new flows.
- No origin push / merge without explicit OK.

---

## File Structure

- Modify: `client/src/pages/owner/OrdersPage.jsx` — mobile chrome (padding/title/search/view), filter declutter (chip rows + Filters sheet), premium mobile cards, banner + pagination polish.
- Reuse: `client/src/components/mobile/MobileSheet.jsx` — the filters bottom sheet (no change).

---

## Task 1: Mobile chrome — collapse padding/title, warm canvas, full-width search, force cards

**Files:** `OrdersPage.jsx`

- [ ] **Step 1: Root padding + canvas.** Change the root `div` from `min-h-screen px-8 py-8 lg:px-12 lg:py-10` to add `max-md:min-h-0 max-md:px-0 max-md:py-0 max-md:-mx-1` (AppLayout already gives the `px-4` gutter + warm-ish surface). Warm canvas is inherited from AppLayout `bg-surface-50`; no per-page bg needed. Desktop keeps `md:px-8 md:py-8 lg:px-12 lg:py-10`.
- [ ] **Step 2: Hide the duplicate header block on mobile.** The header `<div className="flex items-end justify-between">` holds the big `<h1>{title}</h1>` + count + search + view toggle. Wrap the **title/count** column in `max-md:hidden` (MobileAppBar already shows "Orders"). Keep the count reachable — move a compact `{count} orders` line to sit under the mobile search (Step 3) via a `md:hidden` element.
- [ ] **Step 3: Full-width mobile search + count.** Restyle the search container: desktop keeps `w-56`; mobile gets `max-md:w-full`. Below it (mobile only, `md:hidden`) render the `{summary?.totalOrders ?? total} orders` count in `text-[13px] text-gray-400`. Make the header row `flex-col max-md:items-stretch md:flex-row md:items-end`.
- [ ] **Step 4: Force card view on mobile.** The Table/Cards toggle already sits in a `!isRoomOnlyPage` block — add `max-md:hidden` to the toggle wrapper. In the content switch, the condition `viewMode === 'table'` must render the table only at `md+`: wrap the TABLE branch in `hidden md:block` and the CARD branch so it shows on mobile regardless of `viewMode`. Concretely: compute `const effectiveTableView = viewMode === 'table';` then render table inside `<div className="hidden md:block">{effectiveTableView && <table…/>}</div>` and cards inside `<div className={effectiveTableView ? 'md:hidden' : ''}>` so cards always show on mobile and follow the toggle on desktop. Keep both lists fed by `displayOrders`.
- [ ] **Step 5: esbuild + live verify.** From `client/`: `./node_modules/.bin/esbuild src/pages/owner/OrdersPage.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`. Mobile: no giant title, no double padding, full-width search + count, cards show (never a horizontal table); desktop: identical (title, toggle, table all present, toggle still switches).
- [ ] **Step 6: Commit** — `feat(orders): mobile chrome — drop duplicate title/padding, force cards, full-width search`.

---

## Task 2: Filter declutter — chip rows + Filters bottom sheet (mobile)

**Files:** `OrdersPage.jsx` (reuse `MobileSheet`)

- [ ] **Step 1: Import + state.** `import MobileSheet from '../../components/mobile/MobileSheet.jsx';` and add `const [filterSheetOpen, setFilterSheetOpen] = useState(false);`.
- [ ] **Step 2: "Needs you now" horizontal scroll on mobile.** The action-bar wrapper (`<div className="mt-5">`) — give the `OrdersActionBar` a scroll container on mobile without touching desktop: wrap `<OrdersActionBar/>` so on mobile it's `max-md:flex max-md:overflow-x-auto max-md:flex-nowrap max-md:[&::-webkit-scrollbar]:hidden max-md:-mx-4 max-md:px-4`. `OrdersActionBar` itself uses `flex flex-wrap gap-2` — override the wrap on mobile via a wrapper `div` with `max-md:[&>div]:flex-nowrap`. Simpler: pass a `className` through — but to avoid editing the component, wrap in a div `className="max-md:overflow-x-auto max-md:-mx-4 max-md:px-4 [&::-webkit-scrollbar]:hidden"` and add `max-md:flex-nowrap` to ActionBar via a new optional prop `wrapClassName`. Implement: add `wrapClassName` prop to `OrdersActionBar` (default `'flex flex-wrap gap-2'`) and pass `'flex gap-2 flex-wrap max-md:flex-nowrap'`.
- [ ] **Step 3: Type tabs horizontal scroll on mobile.** The tabs `<div className="mt-4 flex flex-wrap gap-2">` → `mt-4 flex gap-2 flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:-mx-4 max-md:px-4 [&::-webkit-scrollbar]:hidden`. Chips already pill-shaped; keep as-is (desktop unaffected — `flex-wrap` still applies at md+).
- [ ] **Step 4: Hide the inline filter row on mobile, add a Filters button.** The filters row `<div className="mt-4 flex flex-wrap items-end gap-3">` (date/status/payment/source/discounted selects) → add `max-md:hidden` (desktop keeps the inline row). Immediately before it, render a `md:hidden` control row: a **Filters** button (white pill, `rounded-full` soft-shadow, funnel SVG icon + "Filters" + a blue count badge = number of active non-default filters) that opens the sheet, plus the date preset kept inline as a compact pill select (date is high-frequency). Active-filter count = `filterChips.length`.
- [ ] **Step 5: The Filters sheet.** Render `<MobileSheet open={filterSheetOpen} onClose={() => setFilterSheetOpen(false)} title="Filters">` containing, stacked full-width with labels: **Status** (`resolvedStatusOptions`), **Payment** (Any/Paid/Unpaid), **Source** (only when `showSource`), and the **Discounted** toggle. Reuse the existing `selectCls`/`selectArrow` but full-width (`w-full`), each under a `text-[12px] font-semibold uppercase tracking-wide text-gray-400` label. Footer: a full-width **"Show N orders"** primary button (blue gradient) that just closes the sheet (filters already applied live), plus a text **"Clear all"** that calls `clearAllFilters()`. Date preset stays out of the sheet (it's the inline pill from Step 4).
- [ ] **Step 6: esbuild + live verify.** Mobile: action bar + type tabs scroll horizontally (no wrap wall); one Filters button + date pill; tapping Filters opens a sheet with status/payment/source/discounted; active chips still show below and clear. Desktop: inline filter row + tabs + action bar exactly as today (no Filters button, no sheet).
- [ ] **Step 7: Commit** — `feat(orders): mobile filter declutter — scroll chips + Filters bottom sheet`.

---

## Task 3: Premium mobile order cards

**Files:** `OrdersPage.jsx` (card view ~:961)

- [ ] **Step 1: Card surface (max-md).** The card `<div className="cursor-pointer rounded-2xl bg-white p-4 shadow-sm transition hover:shadow-md">` → keep desktop; add `max-md:shadow-[0_1px_2px_rgba(12,10,9,.05),0_12px_26px_-16px_rgba(12,10,9,.3)] max-md:rounded-2xl`. Grid gap on mobile: the wrapper `grid gap-4 sm:grid-cols-2 lg:grid-cols-3` → add `max-sm:gap-3` (tighter on phones).
- [ ] **Step 2: Header row — order # + status.** Keep `orderDisplayNo` mono. Status `Badge` stays; ensure the badge column doesn't overflow on narrow screens (`flex-col items-end gap-1` already). Add tabular numerals to any counts.
- [ ] **Step 3: Total + actions row (max-md).** `TotalCell` ₹ already `font-semibold`; wrap price in `tabular-nums tracking-tight`. The action buttons (advance `action.label`, Settle/Pay, self-order badge, ⋮): on mobile bump touch size — advance/settle buttons get `max-md:px-4 max-md:py-2 max-md:text-[13px] max-md:rounded-xl` and blue/green gradient on mobile (`max-md:bg-gradient-to-b`); the advance button uses blue gradient (`from-blue-600 to-blue-700`) instead of `bg-gray-900` on mobile only. Keep desktop styles intact via `md:` overrides where needed.
- [ ] **Step 4: esbuild + live verify.** Mobile cards: soft premium shadow, tabular ₹, ≥44px blue/green action buttons; all badges (internal, rounds, dyno, self-order) + ⋮ cancel present. Desktop card view unchanged.
- [ ] **Step 5: Commit** — `feat(orders): premium mobile order cards — soft shadow, tabular ₹, bigger touch actions`.

---

## Task 4: Pending-approval banner + pagination polish (mobile)

**Files:** `OrdersPage.jsx`

- [ ] **Step 1: Banner (max-md).** The pending-approval banner rows already stack; on mobile ensure Accept/Reject/View wrap comfortably: the action cluster `flex items-center gap-2 shrink-0` → `flex items-center gap-2 shrink-0 max-md:flex-wrap max-md:justify-end`. Bump the Accept/Reject/View buttons to `max-md:min-h-[40px]`. Keep `bg-orange-500` semantics.
- [ ] **Step 2: Pagination (max-md).** The pagination `<div className="mt-6 flex items-center justify-between">` — on mobile show a simpler control: hide the numbered page buttons on mobile (`max-md:hidden` on the number list), keep Prev / Next as ≥44px pills (`max-md:flex-1 max-md:py-2.5 max-md:rounded-xl`), and show "Page {page+1} of {totalPages}" centered between them (`md:hidden`). Desktop keeps the full numbered pager.
- [ ] **Step 3: esbuild + live verify.** Mobile: banner actions wrap + big targets; pagination = Prev · "Page x of y" · Next, all thumb-sized. Desktop: banner + numbered pager unchanged.
- [ ] **Step 4: Commit** — `feat(orders): mobile pending-approval banner + pagination polish`.

---

## Final verification

- [ ] esbuild clean on `OrdersPage.jsx`; `ordersFilters.test.js` still green (`./node_modules/.bin/vitest run src/pages/owner/ordersFilters.test.js`).
- [ ] **Desktop parity** at ≥768px: header (title + search + Table/Cards toggle), summary, banner, action bar, type tabs, inline filter row, table view + numbered pager — all identical to before.
- [ ] Live mobile smoke on Sip & Kush: Orders → no giant title/double padding, full-width search, scrollable action-bar + tabs, Filters sheet, premium cards, thumb pagination; open a card → drawer; open a counter order → settle sheet. Inspect only — no real punch/settle.
- [ ] superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — no origin push / merge without explicit OK.
