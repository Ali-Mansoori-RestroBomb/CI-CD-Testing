# Inventory UI/UX Redesign (Direction D) — Design Spec

**Date:** 2026-06-25 · `[global]` owner feature. A **UI/UX-only** redesign of the inventory area: replace the 12-tab, ~1,700-line `InventoryPage.jsx` with a **task-tile home + focused job screens** ("Direction D"), styled in the dashboard's **orange** design system. 

**Hard scope line — UI ONLY.** No backend / data-model / engine changes. Every endpoint, field, and behaviour is **reused as-is**. The bigger engine ideas (unit conversion, Buy-or-Make unification, packaging consumables, one-tap-KDS waste, a new variance engine) are **parked** in `2026-06-25-inventory-redesign-design.md` and are explicitly **out of scope here**. "Mixes" in this UI = the existing **Preparations** (shown as "Made" items). Stock-take variance = the **existing** daily-register/stock-take variance.

---

## 1. Why
The current page is 12 flat tabs in one 1,700-line file — hard to use and hard to maintain. Owners do a small set of jobs (mostly **count stock daily**, **restock**, **log waste**); the rest is periodic setup. Direction D leads with those jobs.

## 2. Design language (reuse the dashboard system)
- **Palette:** orange primary `#ea580c` (primary-600) for primary actions + active states; **orange-tint** accents (`primary-50` bg / `primary-700` text / `primary-200` border) for active chips, "Made" tags, attention banners; **gray** neutrals (text gray-900, hints gray-500, borders gray-200, dividers gray-100, page bg surface-50); semantic **amber** (warning-*) for LOW, **red** (danger-*) for OUT, **green** for OK.
- **Components (reuse `client/src/components/ui/`):** `Button` (primary/secondary/ghost), `Input`, `Card` (rounded-xl, border-gray-200, shadow-card), `Badge` (success/warning/danger/info=orange-tint/neutral), `StatCard` (orange icon badge), `PageHeader`, `Alert`, `EmptyState`, `Skeleton`. Icons = inline SVG from `components/icons` (extend as needed). **NO emoji.** Font Inter; `rounded-xl` cards, `rounded-lg` controls.
- **Responsive:** works tablet → laptop → phone (tiles reflow 2-up→1-up; the stock-take list + tables go single-column on narrow). 

## 3. Information architecture — 12 tabs → a task home
**Home = "What do you want to do?"** task tiles, daily jobs first:

- **Every day:** **Take today's stock** (hero tile, status: not-done/done) · **Restock** (N low) · **Log waste**
- **Manage:** **All stock** · **Order supplies** · **Recipes & mixes** · **Reports**

Every one of the 12 tabs lands in a job: all/ingredients/alerts/dashboard → **All stock** + the home attention counts; register/stock-take → **Take today's stock**; waste → **Log waste**; recipes/preparations → **Recipes & mixes**; suppliers/purchase-orders → **Order supplies**; stock-report → **Reports**.

## 4. Screen specs (each reuses existing endpoints/components)

### 4.0 Home (`InventoryHome`)
- `PageHeader` "Inventory" + a one-line status ("4 items need attention" from `GET /inventory/unified` or `/dashboard`).
- Two tile groups (Every day / Manage). The **Take today's stock** tile shows whether today's register is done (from the register status). **Restock** shows the low count; tiles are orange-accented when they need attention.
- Each tile routes to its job screen (sub-routes, see §5).

### 4.1 Take today's stock (`StockTakeToday`) — the daily heartbeat
- Reuses the **daily register / stock-take** data: `GET /inventory/unified?date=` (+ `daily-stock/:date`) → per item: opening, **systemExpected** (and **brainExpected** when `brainExpectedStock`), current.
- Items grouped by **category**; each row: name · faint "should be ≈ X" · a big **count input** · unit. When the typed count ≠ expected → an **amber gap chip** (e.g. −1.6); tapping it opens the existing **variance-reason** picker (Wastage/Theft/Spillage/Measurement Error/Unrecorded Usage/Received Unlogged/Other).
- Sticky footer: "**N of M counted · K variances**" + **Submit stock take**. Submit → the existing register-submit / `POST /inventory/stock-take` (whichever path; preserve current validation: all counted + reasons for variances) → updates live stock via the existing path + logs adjustments. **Reopen** (owner) preserved.
- Fast entry: tab/enter moves to the next box.

### 4.2 Restock (`Restock`)
- The low/out items (from the unified payload / `/inventory/alerts` / `/dashboard` low-list): name · current vs par · deficit. 
- Actions (existing): **Accept suggested par** (single + the bulk "Accept all" banner, `accept-suggested-par` / `accept-all-suggested-pars`); **Start order** → hands the low items into the Order-supplies PO create flow (pre-filled). Expiring-soon items surfaced here too.

### 4.3 All stock (`AllStock`)
- The full item list (Bought ingredients **and** Made/Preparations together, with a small **MADE** tag for preparations). Row: name · category tag · current stock + unit · LOW/OUT tag; **inline − / + stepper** *or* "Update" → adjusts stock through the existing stock-update path. Search + **All / Low / Out / category** filter.
- **+ Add item** → the existing ingredient add/edit form (name, unit, category, supplier, currentStock, minimumStock, costPerUnit, expiryDate) in a drawer. Edit/Delete preserved. (Made items edit via Recipes & mixes.)

### 4.4 Order supplies (`OrderSupplies`)
- Two sections (or sub-tabs): **Purchase orders** (list w/ status badges draft/sent/partial/received/cancelled; create form: supplier + item rows {ingredient, qty, ₹/unit}; **Receive** modal → stock-up via existing path) and **Suppliers** (CRUD: name, contact, phone, email, payment terms, lead time, notes). All existing endpoints.

### 4.5 Recipes & mixes (`RecipesMixes`)
- **Recipes** (cards: dish · cost · **margin %** · yield · ingredient BOM; form: menu item + yield + ingredient rows) and **Preparations / "Mixes"** (cards: name · price/Free · calculated cost · yield; form: name, category, price, yield, ingredient rows; deactivate). All existing endpoints + cost/margin calc preserved.

### 4.6 Reports (`InventoryReports`)
- The stock report: period (Daily/Monthly/Yearly) + date, the movement table (opening/received/consumed/wasted/adjusted/closing/live/variance) + totals + **Export CSV**. Existing endpoint. (Stock value/valuation summary surfaced here + on the home.)

### 4.7 Log waste (`LogWaste`)
- The existing waste log: list (date/ingredient/qty/reason/by/notes) + a simple log form (ingredient, quantity, reason [Spoilage/Cooking Error/Over Portion/Breakage/Expired/Other], notes) → existing waste endpoint (deducts via the stock path, type `waste`). Reachable from the home tile.

## 5. Routing, gating & component structure
- **Route:** keep `/inventory`. Add a gate so the **new home** renders when enabled, else the **legacy** `InventoryPage` (untouched). Reuse the existing `flags.unifiedInventoryPage` **or** add `flags.inventoryHome` (boolean, default false) — flip per restaurant (superadmin), like `spotMapOrdering`. Legacy page stays intact for everyone until flipped → zero risk to current users.
- **Sub-routes / views:** `InventoryHome` + one component per job screen (`StockTakeToday`, `Restock`, `AllStock`, `OrderSupplies`, `RecipesMixes`, `InventoryReports`, `LogWaste`) under `client/src/pages/owner/inventory/` (+ shared bits in `components/inventory/`). This **decomposes the 1,700-line monolith** into focused files — each screen wraps the existing data hooks/endpoints, so logic is reused, not rewritten. A simple in-page router (state or nested route) switches home ↔ job; a back affordance returns to home.
- **No server changes.** All data via existing endpoints (listed in §4). The legacy `InventoryPage.jsx` is **not modified** (the new screens may lift/share its data-fetching helpers into small hooks).

## 6. Testing
- **Client (vitest):** Home renders the tiles + attention counts + routes to each job. StockTakeToday: renders items by category with expected, typing a differing count shows the gap chip + reason, submit calls the existing endpoint with the counts/variances. AllStock: list + filter + inline update calls the stock-update endpoint; Add-item form submits the ingredient shape. Restock: accept-par (single + bulk) calls the endpoints; "Start order" pre-fills the PO. Order/Recipes/Reports/Waste: each renders + its primary action hits the correct existing endpoint.
- **No-regression:** legacy `InventoryPage` unchanged (gate off = identical). Build clean.
- Each screen is small enough to test in isolation (the decomposition is part of the value).

## 7. Constraints
- UI only; **reuse every endpoint + field + behaviour**; do not change `stockMutator`, models, or controllers. NO emoji (inline SVG). Orange design system + the shared `ui/` components. Flag-gated, default off, legacy intact. Plan-gated under the existing `inventory` feature. Mobile→desktop responsive.

## 8. Open decisions (resolve in planning)
- **Gate flag:** reuse `unifiedInventoryPage` vs a fresh `inventoryHome`. (Lean: a fresh `flags.inventoryHome` to avoid colliding with the unused Phase-D unified page state.)
- **Navigation mechanic:** in-page view state vs real nested routes (`/inventory/stock-take` …). (Lean: nested routes so back/deep-link work + each screen lazy-loads.)
- **All stock "Made" items:** show preparations inline in the list (read-only stock + tag, edit via Recipes & mixes) vs only under Recipes & mixes. (Lean: show inline with a MADE tag, edit routes to Recipes & mixes.)
- **Stock-take source:** confirm whether "Take today's stock" submits via the **daily-register** submit or the **stock-take** endpoint (they overlap today) — pick one in planning and keep its exact validation.
