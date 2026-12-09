# Chain Master Console — Consolidated Reports + Cross-branch Offers

**Date:** 2026-07-12
**Status:** Design approved, ready for implementation plan
**Builds on:** `2026-07-12-chain-group-foundation-design.md` (the group identity, login, branch enter/resume, view-only gate, and consolidated `GET /group/summary` already exist on branch `feat/chain-group`).
**Scope:** Turn the group owner's landing page from a summary+launcher into a **Master Console** the group owner runs the whole chain from. This spec details **Phase 1 (console shell + consolidated reports)** and **Phase 2 (cross-branch offers, fan-out)**. Phases 3–4 (richer overview, cross-branch menu/inventory/staff) are outlined for later specs.

## Problem

Today the group owner lands on Group Home — a per-branch summary with an **Open** button that drops them into a single branch's full owner dashboard. Everything for one branch is reachable, but there is no place to work **across** branches: no consolidated reports, no way to launch an offer to several branches at once. The group owner wants to manage the chain from their own console.

## Goals

- A **Master Console** with its own sidebar (Overview · Reports · Offers · Branches), all pages group-scoped and driven by the group session — no branch entry required.
- **Consolidated Reports** over any date range: combined totals + side-by-side per-branch comparison (Sales and Expenses in this spec; P&L/GST fold in later via the same pattern).
- **Cross-branch Offers**: create an offer once and **fan it out** to selected branches; see live offers per branch and toggle them — all from the master.
- Reuse the foundation's proven patterns (`computeTodaySummary`, per-branch timezone, graceful degrade, group-token auth, view-only protection).

## Non-goals (this spec)

- P&L / GST consolidated reports (Phase 1b — same fan-out pattern, later).
- Cross-branch Menu / Inventory / Staff management (Phase 4).
- Richer Overview visuals — trends, alerts, quick links (Phase 3). Overview stays the existing summary in this spec.
- Editing an offer's content after fan-out across branches (v1 supports create + enable/disable; per-branch content edits happen by entering the branch).

---

## A. Shared server primitive: `forEachBranch`

`server/src/controllers/group.controller.js` gains a helper (or a small `server/src/services/groupFanout.js`):

```js
// Resolve the group's member branches and run fn(restaurant, access) for each,
// concurrently, degrading per-branch: a thrown fn → { restaurantId, error } instead of failing all.
async function forEachBranch(group, fn) { /* Promise.all over group.branches, catch per branch */ }
```

Returns `[{ restaurantId, name, access, value?, error? }]`. Used by every consolidated read and every fan-out write. Reads run for all branches; writes skip `access === 'view'` branches (reported as `skipped: 'view-only'`).

All new routes mount under `/api/v1/group/*` guarded by `authenticate, requireGroupContext` (the guard added in the foundation fix — accepts a pure `group_owner` token; the console always runs on the group cookie).

---

## B. Phase 1 — Consolidated Reports (read-only)

### B1. Sales — `GET /api/v1/group/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD`

Reuse `computeTodaySummary(restaurantId, { start, end })` (already window-generic). For each branch resolve the window in the branch's own timezone via `dateRangeInTZ`, call `computeTodaySummary`, merge:

```
{
  range: { from, to },
  totals: { sales, orders, avgOrderValue, branchCount },
  byPayment: { cash, upi, card, online, unpaid },        // summed across branches
  byChannel: { dine_in, delivery, counter, room },        // summed
  branches: [ { restaurantId, name, city, access, sales, orders, avgOrderValue, live } ],
  topItems: [ { name, qty, sales } ],                     // rolled up, top 10
}
```

Missing `from`/`to` defaults to today (each branch's tz). A branch that throws contributes zeros + `live:false` and is still listed.

### B2. Expenses — `GET /api/v1/group/reports/expenses?from&to`

New helper `computeExpenseSummary(restaurantId, { start, end })` in `server/src/utils/expenseSummary.js`:
- Aggregates `Expense` where `restaurantId` matches and `occurredAt ∈ [start,end)`, `approval.status !== 'rejected'`.
- Returns `{ expense, withdrawal, deposit, byPaymentMode: { cash, upi, card, bank, credit }, total }` (sums by `type` and `paymentMode`).

`GET /group/reports/expenses` fans this out and merges:

```
{
  range,
  totals: { expense, withdrawal, deposit, net, branchCount },
  byPaymentMode: { cash, upi, card, bank, credit },
  branches: [ { restaurantId, name, access, expense, withdrawal, deposit, net, live } ],
}
```

### B3. Client — `GroupLayout` + `GroupReports`

- **`client/src/layouts/GroupLayout.jsx`** — a group-scoped layout: header (chain name + a "Log out" / account control), a sidebar with nav links (Overview `/group`, Reports `/group/reports`, Offers `/group/offers`, Branches `/group/branches`), and an `<Outlet/>`. Guards: if not `isGroup()`, redirect to `/login`. Real inline SVG icons, no emoji. Mirror the visual language of `OwnerLayout`/`AppLayout` but simpler.
- **Route restructure** in `App.jsx`: move the group routes under a `GroupLayout` parent:
  ```
  /group            → GroupLayout
    index           → GroupHome (Overview — existing component, unchanged)
    reports         → GroupReports
    offers          → GroupOffers   (Phase 2)
    branches        → GroupBranches  (a full-page branch list = the existing card grid; "Open"/switch reused)
  ```
  (The existing top-level `/group` route is replaced by this nested tree. GroupHome moves under the layout as the index.)
- **`client/src/pages/group/GroupReports.jsx`** — a date-range picker (Today / This week / This month / custom from–to), tabs **Sales | Expenses**, calling `getGroupSalesReport(from,to)` / `getGroupExpenseReport(from,to)`. Renders combined KPI cards + a **per-branch comparison table** (sortable columns) + (Sales) a top-items list. Loading + error states. Reuse `BranchCard`-style formatting where sensible; real SVG icons.
- **`client/src/pages/group/GroupBranches.jsx`** — the branch card grid extracted from the current GroupHome "Open" surface (so Overview can slim down later). For this spec it can simply render the existing branch cards full-page.
- API helpers in `client/src/api/group.js`: `getGroupSalesReport(from,to)`, `getGroupExpenseReport(from,to)`.

---

## C. Phase 2 — Cross-branch Offers (fan-out writes)

### C1. Extract an offer-create service

`server/src/services/offer.service.js` gains `createOfferForRestaurant(restaurantId, body, actor)` — the current body-validation + `Offer.create(...)` logic lifted out of `offer.controller.js:createOffer` so both the per-branch controller and the group fan-out call one path. `offer.controller.js:createOffer` becomes a thin wrapper. (No behavior change for the existing per-branch endpoint; covered by re-running its tests.)

### C2. Endpoints

- `GET /api/v1/group/offers` — `forEachBranch` → each branch's active/live offers (query `Offer` by restaurantId). Returns `{ branches: [ { restaurantId, name, access, offers: [ { id, label, type, value, code, isActive } ] } ] }`.
- `POST /api/v1/group/offers` — body: the offer fields (label, type, value, minOrderAmount, code, itemIds?, startAt?, endAt?, …) **+ `restaurantIds: []`**. For each requested branch that is a member AND `access === 'full'`, call `createOfferForRestaurant`. Returns `{ created: [ { restaurantId, offerId } ], skipped: [ { restaurantId, reason: 'view-only' | 'not-a-member' } ], failed: [ { restaurantId, error } ] }`. `itemIds` (menu-item scoped offers) are per-branch — if provided, they must be resolved per branch or the offer is created chain-wide only when item-agnostic; v1 restricts fan-out to **non-item-scoped** offer types (flat/percentage/min-order/code) and rejects item-scoped fan-out with a clear message (item-scoped offers are created by entering the branch). State this limit in the UI.
- `PATCH /api/v1/group/offers/toggle` — body `{ restaurantIds: [], offerIds: [], isActive }` OR a `code`-based match; flips `Offer.isActive` on the matching offers in the named branches (skip view-only). Returns per-branch result. (Keep it simple: toggle by explicit `{restaurantId, offerId}` pairs echoed back from `GET /group/offers`.)

### C3. Client — `GroupOffers.jsx`

- **Create panel**: offer fields + a **branch multi-select** (checkbox list of `full`-access branches; `view` branches shown disabled with a "view-only" note). Submit → `POST /group/offers` → show the created/skipped/failed summary inline. Item-scoped types disabled with an explainer.
- **Live offers by branch**: list from `GET /group/offers`, each offer with an **enable/disable** toggle (`PATCH /group/offers/toggle`), `view`-branch offers read-only.
- API helpers: `getGroupOffers()`, `createGroupOffer(body)`, `toggleGroupOffers(body)`.

---

## D. Later phases (outline only)

- **Phase 3 — Richer Overview**: per-branch trend sparklines, alert badges (low stock / open complaints / printer offline), Today/Week/Month toggle, quick links straight into a branch's Reports/Offers. Slims GroupHome into a true dashboard.
- **Phase 1b — P&L / GST consolidated**: same `forEachBranch` + a `computeX(rid,{start,end})` helper per report, added as tabs to `GroupReports`.
- **Phase 4 — Cross-branch Menu / Inventory / Staff**: fan-out create/update via services, per-branch skip on view-only; combined inventory/low-stock view.

---

## E. Auth & safety (applies throughout)

- Every `/group/*` route: `authenticate, requireGroupContext`; the console runs on the group cookie. `loadGroup(req)` uses `req.user.groupId`.
- **Writes never touch a `view`-only branch** — `forEachBranch` marks them `skipped`, surfaced in the UI. A branch not in `group.branches` is `not-a-member` (never written).
- Reads degrade per branch (zeros + `live:false`), never fail the whole request.
- No new plan gate in this spec (group is superadmin-provisioned). A `chainConsole` plan feature can gate later.
- No emoji in UI — inline SVG only. ES modules server-side. Error shape `{ error }`.

## F. Testing

**Server**
- `forEachBranch`: runs fn per branch, one throwing branch degrades to `{error}` without failing others; view-only branches excluded from the write set.
- `GET /group/reports/sales`: two-branch fixture over a date range merges totals/byPayment/topItems; a failing branch → zeros+live:false.
- `computeExpenseSummary` + `GET /group/reports/expenses`: sums by type & paymentMode across branches.
- `createOfferForRestaurant` service parity: creates an equivalent Offer to the old controller path (re-run existing offer controller tests — no regression).
- `POST /group/offers`: creates in full branches, skips view-only + non-members, reports created/skipped/failed; item-scoped fan-out rejected with 400.
- `PATCH /group/offers/toggle`: flips isActive only in named full branches.

**Client**
- `GroupLayout`: renders sidebar + redirects non-group to /login.
- `GroupReports`: renders combined KPIs + per-branch comparison from mocked sales/expense payloads; date-range change refetches.
- `GroupOffers`: create form posts selected branch ids; view-only branches disabled; live-offers toggle calls the API.

Server tests: `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`. Client: vitest under node 22.

## G. Rollout

- Additive; no migration. Continues on `feat/chain-group`.
- Deploy: server pull + client rebuild. No brain change, no new dependency.
