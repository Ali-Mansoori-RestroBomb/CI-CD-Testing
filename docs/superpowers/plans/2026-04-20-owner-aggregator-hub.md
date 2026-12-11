# Owner Aggregator Hub — Plan

**Date:** 2026-04-20
**Branch:** `feat/dyno-aggregator`
**Motivation:** Aggregator ops are spread across (1) `/settings/integrations/dyno` (connect + test), (2) `AggregatorAlertBanner` on `/dashboard`, (3) `ItemMappingWizard` modal inside `MenuManager`, (4) pause/resume inline on `/dashboard`. An operator running Swiggy + Zomato traffic has to jump between three screens to triage. One hub page, nav-gated on `aggregatorSync`, consolidates the workflow.

## Goals

- One sidebar entry → one page → five tabs covering the full aggregator op surface.
- No global overlays moved (RingModal / AudioUnlockBanner stay global on Dashboard, KDS, TableMap, Orders).
- Re-use existing components; no duplication of state logic.
- Additive — do not delete `IntegrationsDynoPage` yet (keep `/settings/integrations/dyno` route as an alias redirect to `/aggregator?view=overview`), so any bookmarks / deep-links keep working.

## Scope — in

- New page `AggregatorHubPage.jsx` at `/aggregator`.
- Five tabs: **Overview · Mapping · Alerts · Orders · Settings**.
- Sidebar nav entry replaces the current `Swiggy / Zomato` link, same `aggregatorSync` feature gate.
- Tiny backend tweak: add `source` query param to `GET /restaurants/:rid/orders` (optional, CSV, e.g. `source=swiggy,zomato`) so the Orders tab can filter.
- Re-wire `MenuManager` Sync buttons to also deep-link to `/aggregator?view=mapping&vendor=swiggy` (keep the inline modal for now — one entry point at a time).

## Scope — out

- Do not move `AggregatorRingModal` / `AudioUnlockBanner` / `useAggregatorRing` — they must stay global so rings fire no matter which page the owner is on.
- Do not change the `Dashboard` aggregator status card + pause buttons in this PR (we'll delete them in a follow-up once the hub proves out — avoids ripping out two UIs at once).
- No new endpoints beyond the `source` filter.
- No e2e changes — existing `aggregator-smoke.spec.js` keeps working.

## File plan

### New files

| Path | Purpose |
|------|---------|
| `client/src/pages/owner/AggregatorHubPage.jsx` | Tabbed hub page. ~300 LOC. |
| `client/src/components/aggregator/hub/OverviewTab.jsx` | Connection + pause/resume + test + "how it works". Reuses `GET /aggregator/status`. |
| `client/src/components/aggregator/hub/MappingTab.jsx` | Vendor picker + inline `ItemMappingWizard` content (not modal). Shows mapped/unmapped count. |
| `client/src/components/aggregator/hub/AlertsTab.jsx` | Full alerts list (open + dismissed filter), dismiss action, "Fix mapping" shortcut → `?view=mapping`. |
| `client/src/components/aggregator/hub/OrdersTab.jsx` | Recent Swiggy/Zomato orders list with `externalOrderId`, status, created at, link to `/orders/:id`. |
| `client/src/components/aggregator/hub/SettingsTab.jsx` | Toggle `settings.aggregator.autoAccept`, `ringSeconds`, `reescalateSeconds`. PATCHes `/restaurants/me` settings. |
| `client/src/api/aggregator.js` | Thin axios wrappers: `getStatus`, `connect`, `test`, `pause`, `resume`, `listAlerts`, `dismissAlert`, `listOrders({ source })`, `updateAggregatorSettings`. One file — avoids every tab re-writing URLs. |

### Modified files

| Path | Change |
|------|--------|
| `client/src/App.jsx` | Add `import AggregatorHubPage from './pages/owner/AggregatorHubPage.jsx'`. Add `<Route path="aggregator" element={<AggregatorHubPage />} />`. Convert `settings/integrations/dyno` route to a `<Navigate to="/aggregator" replace />` alias. |
| `client/src/layouts/OwnerLayout.jsx` | In the `Settings` nav group (line 77) change `to: '/settings/integrations/dyno'` → `to: '/aggregator'` and label `'Swiggy / Zomato'` → `'Aggregator'`. Keep the `feature: 'aggregatorSync'` gate. |
| `client/src/pages/owner/MenuManager.jsx` | `Sync Swiggy` / `Sync Zomato` buttons still open the inline wizard (no change). Add a small "Manage in Aggregator Hub" link below. |
| `client/src/components/aggregator/ItemMappingWizard.jsx` | Split out a `MappingWizardBody` that takes the same props but renders without the fixed-overlay chrome, so `MappingTab` can embed it inline. Keep the default export (modal) untouched for `MenuManager`. |
| `client/src/pages/owner/IntegrationsDynoPage.jsx` | Delete (route becomes an alias). |
| `client/src/pages/owner/Dashboard.jsx` | Leave alone in this PR (follow-up removes the inline pause/resume block once the hub is validated). |
| `server/src/controllers/order.controller.js` | In `listOrders`, accept `source` query param (CSV). Add to `filter.source = { $in: [...] }`. |
| `docs/superpowers/plans/2026-04-20-owner-aggregator-hub.md` | This file. |
| `CLAUDE.md` | One-line entry: new `/aggregator` hub page, gated on `aggregatorSync`. |

### Deleted files

- `client/src/pages/owner/IntegrationsDynoPage.jsx` (content migrated into `OverviewTab.jsx`).

## Component design

### `AggregatorHubPage.jsx`

```jsx
// Shape
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'mapping', label: 'Item mapping' },
  { key: 'alerts', label: 'Alerts', badgeFromCount: 'openAlerts' },
  { key: 'orders', label: 'Recent orders' },
  { key: 'settings', label: 'Settings' },
];

function AggregatorHubPage() {
  const restaurant = useRestaurant();
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'overview';

  // One network load: status + alerts count (used for tab badge)
  const [status, setStatus] = useState(null);
  const [alertCount, setAlertCount] = useState(0);

  useEffect(() => { /* getStatus + listAlerts().then(a => setAlertCount(a.length)) */ }, [restaurantId]);

  // Plan gate
  if (!hasPlanFeature(restaurant, 'aggregatorSync')) {
    return <PageHeader title="Aggregator" description="Not enabled on your plan." />;
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Aggregator" description="Swiggy + Zomato via Dyno" />
      <TabsBar tabs={TABS} active={view} onChange={(v) => setParams({ view: v })} badge={{ alerts: alertCount }} />
      {view === 'overview' && <OverviewTab restaurantId={restaurantId} status={status} onRefresh={reload} />}
      {view === 'mapping' && <MappingTab restaurantId={restaurantId} />}
      {view === 'alerts' && <AlertsTab restaurantId={restaurantId} onFixMapping={() => setParams({ view: 'mapping' })} />}
      {view === 'orders' && <OrdersTab restaurantId={restaurantId} />}
      {view === 'settings' && <SettingsTab restaurant={restaurant} />}
    </div>
  );
}
```

### `OverviewTab.jsx`

Renders two cards (Swiggy, Zomato), each with:
- Configured? (resId + edit button → inline form)
- Last webhook / last poll timestamps
- Pause/resume button (with minutes dropdown)
- Test button (calls `POST /aggregator/test/:vendor`)

Below the cards: a third card for "Sync last 24h orders" which calls `POST /aggregator/sync-history`.

Replaces 100% of what `IntegrationsDynoPage` does today + adds pause/resume + history sync (the pause button is currently only on Dashboard).

### `MappingTab.jsx`

Vendor chips (Swiggy / Zomato). When a vendor is selected:
- Fetches `/aggregator/catalog/:vendor`.
- Shows a count header: "X of Y items mapped".
- Renders the same body as `ItemMappingWizard` but without the fixed overlay chrome — extracted as `MappingWizardBody`.
- Save button at the bottom; on save, refreshes and stays on the tab.

Deep-link support: `?view=mapping&vendor=swiggy`.

### `AlertsTab.jsx`

- Full table (not just a banner summary): `createdAt | type | payload snippet | action`.
- Filter: `open` (default) / `dismissed` / `all`.
- Per-row Dismiss button.
- If the row is `unmapped_item`, the action column shows **Fix mapping** which fires `onFixMapping` (parent sets `?view=mapping`).
- Re-uses `GET /aggregator/alerts` (already filters by `dismissedAt: null`). For `dismissed` / `all`, pass `status=dismissed` / `status=all` → tiny server change: extend `listAlerts` controller to honor `?status=`.

(Add this to the server change list.)

### `OrdersTab.jsx`

- `GET /restaurants/:rid/orders?source=swiggy,zomato&limit=50&sortOrder=desc`.
- Columns: `orderNumber | vendor | externalOrderId | items count | total | status | createdAt`.
- Status badge uses the same color map as Orders page.
- Row click → navigates to `/orders?search=ORDERNUMBER` (deep-link reuse of existing Orders page).

### `SettingsTab.jsx`

Form over `restaurant.settings.aggregator`:
- `autoAccept` (boolean) — if true, rings immediately set `received` without operator action (gated behind existing `aggregatorAutoSync` if we want another tier; for now mirror `settings.aggregator.autoAccept`).
- `ringSeconds` (30–120, default 80).
- `reescalateSeconds` (default 30).

PATCH to `/restaurants/me` with `{ settings: { aggregator: { ... } } }` — reuses the existing shallow-merge handler.

## Backend changes

### 1. `order.controller.js` — `source` filter in `listOrders`

```js
// after existing filters
const sourceRaw = String(req.query.source || '').trim();
if (sourceRaw) {
  const sources = sourceRaw.split(',').map((s) => s.trim()).filter(Boolean);
  const validSources = ['dinein', 'delivery', 'swiggy', 'zomato'];
  const filtered = sources.filter((s) => validSources.includes(s));
  if (filtered.length) filter.source = { $in: filtered };
}
```

No new index needed — Mongo can use `{ restaurantId, createdAt }` with an in-memory filter on `source` at our volumes (≤ 25 per page). Add an index if we ever paginate deeply.

### 2. `aggregator.controller.js` — `listAlerts` honors `?status=`

```js
const status = String(req.query.status || 'open');
const query = { restaurantId: req.params.rid };
if (status === 'open') query.dismissedAt = null;
else if (status === 'dismissed') query.dismissedAt = { $ne: null };
// status === 'all' → no filter
```

Purely additive; existing callers (AlertBanner) pass no `status` → still get open-only.

### 3. `restaurant.controller.js` — confirm `settings.aggregator` PATCH path

Already works via the shallow-merge handler at `restaurant.controller.js:138` (per earlier memory). Verify by grepping for `settings.aggregator`.

## Build sequence

1. **Backend (small, safe):**
   - Add `source` filter to `listOrders` in `order.controller.js`. Run existing tests.
   - Add `?status=` to `listAlerts`. No test exists; add one (`controllers/aggregator.controller.test.js`).
2. **API client:**
   - Create `client/src/api/aggregator.js` with all wrappers.
3. **Component extract:**
   - Split `MappingWizardBody` out of `ItemMappingWizard.jsx`. Keep default export unchanged. Verify MenuManager still works.
4. **Tabs (in order):**
   - `OverviewTab.jsx` — migrate `IntegrationsDynoPage` content + add pause/resume + sync-history.
   - `SettingsTab.jsx` — simplest form, validates schema.
   - `AlertsTab.jsx` — list + filter + dismiss + fix-mapping shortcut.
   - `OrdersTab.jsx` — list with source filter.
   - `MappingTab.jsx` — embeds `MappingWizardBody`.
5. **Hub page:**
   - `AggregatorHubPage.jsx` — shell + `useSearchParams` + plan gate.
6. **Routing + nav:**
   - `App.jsx` — add route, alias `/settings/integrations/dyno` → `/aggregator`.
   - `OwnerLayout.jsx` — flip nav entry.
7. **Delete old page:**
   - Remove `IntegrationsDynoPage.jsx`.
8. **Docs:**
   - One-line addition in `CLAUDE.md`.

## Verification

- [ ] `/aggregator` renders for an owner on a restaurant with `aggregatorSync` ON.
- [ ] `/aggregator` shows "Not enabled" for a restaurant without the feature (and is hidden from sidebar).
- [ ] `/settings/integrations/dyno` redirects to `/aggregator`.
- [ ] Overview: Test buttons work for both vendors. Pause/resume persists. Sync-history returns counts.
- [ ] Mapping: vendor switch loads catalog. Saving persists `swiggyItemId` / `zomatoItemId` on MenuItems (verify via MongoDB or by returning to the tab).
- [ ] Alerts: existing alerts show; `Fix mapping` jumps to Mapping tab. Dismiss moves the row to dismissed filter.
- [ ] Orders: only shows `source: swiggy|zomato` rows. Dine-in/delivery orders are absent.
- [ ] Settings: ring seconds updates persist (check Network tab PATCH payload).
- [ ] Running the existing `aggregator-smoke.spec.js` still passes (it only hits webhook → ring → accept, doesn't touch the hub, so should be unaffected).

## Risks & mitigations

| Risk | Mitigation |
|------|-----------|
| Pause/resume also lives on Dashboard → user confusion about two entry points | Leave Dashboard block for now. Follow-up PR removes it once hub is validated. |
| Inline MappingTab reuses `MappingWizardBody` but the modal still exists in MenuManager — two copies in DOM if user opens both | They're on different routes, can't happen. |
| Orders endpoint now has an extra filter — any caller passing garbage `source=` | We validate against a whitelist; unknowns are dropped silently. No 400. |
| `settings.aggregator` shape drift — if schema changes later | SettingsTab reads from `restaurant.settings?.aggregator || {}` with defaults. Schema defaults already set in `Restaurant.js:184`. |
