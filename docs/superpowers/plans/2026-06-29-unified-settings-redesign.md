# Unified Settings Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 1233-line single-scroll `SettingsPage` + the 3 separate settings routes with one two-pane settings home (left category rail + search → wide content pane), 8 deep-linkable categories, reusing every existing setting component verbatim.

**Architecture:** A data-driven **category registry** (`settingsCategories.jsx`) lists 8 categories, each with gated sections whose `render()` returns existing setting components. A **shell** (`SettingsLayout`/`SettingsRail`/`SettingsContent`) renders the rail + the active category from the route `:category`. Inline bits currently hard-coded in `SettingsPage` and the bodies of the 3 absorbed pages are extracted into small section components the registry renders. No setting logic is rewritten.

**Tech Stack:** React + React-Router + Vite + Tailwind + Zustand + Vitest (node 22 x64).

## Global Constraints
- **Client-only, no server change.** Reuse existing setting components verbatim (no logic/field/API rewrite).
- Orange/slate Tailwind, **NO emoji** (inline SVG icons). `focus-visible:ring-2`, `cursor-pointer`, `tabular-nums` on numbers.
- node 22 x64 for tests: `cd client && npx vitest run <path>`. Each task ends `npm run build` (clean).
- **Preserve every setting** — the spec's migration table is the contract; a registry-walk test asserts each row renders.
- **Don't break deep links** — old routes redirect (`/kitchen/settings`→`/settings/kitchen`, `/upsell-settings`→`/settings/ordering`, payment-settings route→`/settings/billing`).
- Gating preserved (segment/plan/flags); a category with no visible section is hidden from the rail.
- Spec: `docs/superpowers/specs/2026-06-29-unified-settings-redesign-design.md`. Don't commit `.superpowers/`.

## File Structure
**Create:** `client/src/pages/owner/settings/settingsCategories.jsx` (registry + `getVisibleCategories`), `SettingsLayout.jsx`, `SettingsRail.jsx`, `SettingsContent.jsx`, `useSettingsToast.js`, and `client/src/pages/owner/settings/sections/*.jsx` (extracted inline sections). **Modify:** `App.jsx` (routes + redirects), `OwnerLayout.jsx` (nav collapse), `SettingsPage.jsx` (becomes a thin wrapper rendering `SettingsLayout`). **Reuse verbatim:** `ChargesSettings`, `CategoryColorsSettings`, `DiscountPresetsSettings`, `UpiQrSettings`, `ReceiptDesigner`, `FastKeysSettings`, `OperatingHoursSettings`, `KotSettings`, `LoyaltySettings`, `NotificationSettings`, `PrinterModeSelector`.

**Note on heterogeneous props (read before Task 1):** reused components take different props — `ChargesSettings({settings, onSave})`, `KotSettings({restaurant, onSettingsSaved})`, `LoyaltySettings({restaurant, onSave})`, `NotificationSettings({restaurantId})`, `OperatingHoursSettings(...)`. The registry's `render({restaurant, refetch, notify})` adapts each: it passes whatever that component needs and maps its save callback to `refetch`/`notify`. Each `render` is written per-component (read the component's signature first).

---

### Task 1: Category registry + gating helper

**Files:** Create `client/src/pages/owner/settings/settingsCategories.jsx`; Test `client/src/pages/owner/settings/__tests__/settingsCategories.test.jsx`
**Interfaces — Produces:** `SETTINGS_CATEGORIES` (array), `getVisibleCategories(restaurant)` → filtered array (categories whose `gate` passes AND have ≥1 visible section), each section filtered by its own `gate`.

- [ ] **Step 1: Read** the spec's migration table + these component signatures (grep each): `ChargesSettings`, `KotSettings`, `LoyaltySettings`, `NotificationSettings`, `OperatingHoursSettings`, `CategoryColorsSettings`, `DiscountPresetsSettings`, `UpiQrSettings`, `ReceiptDesigner`, `FastKeysSettings`, `PrinterModeSelector`. Note each one's props + save callback name.
- [ ] **Step 2: Write the failing test** (`settingsCategories.test.jsx`):
```jsx
import { describe, it, expect } from 'vitest';
import { SETTINGS_CATEGORIES, getVisibleCategories } from '../settingsCategories.jsx';

const base = { _id: 'r1', segment: 'restro', settings: {}, plan: { tier: 'growth', isActive: true } };

describe('settings registry', () => {
  it('has 8 categories with stable ids', () => {
    expect(SETTINGS_CATEGORIES.map((c) => c.id)).toEqual(
      ['general','ordering','fast-pos','kitchen','billing','delivery','notifications','account']
    );
  });
  it('hides Delivery unless delivery is enabled', () => {
    const ids = getVisibleCategories(base).map((c) => c.id);
    expect(ids).not.toContain('delivery');
    const withDelivery = { ...base, settings: { deliveryEnabled: true } };
    expect(getVisibleCategories(withDelivery).map((c) => c.id)).toContain('delivery');
  });
  it('shows QSR/counter section only for qsr segment', () => {
    const general = getVisibleCategories(base).find((c) => c.id === 'general');
    expect(general.sections.find((s) => s.id === 'qsr-counter')).toBeUndefined();
    const qsr = getVisibleCategories({ ...base, segment: 'qsr' }).find((c) => c.id === 'general');
    expect(qsr.sections.find((s) => s.id === 'qsr-counter')).toBeTruthy();
  });
});
```
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/settings/__tests__/settingsCategories.test.jsx` → FAIL.
- [ ] **Step 4: Implement** `settingsCategories.jsx`. Each category: `{ id, label, icon: <svg/>, gate: (r)=>bool (default true), sections: [{ id, label, gate?, render: ({restaurant, refetch, notify}) => <JSX> }] }`. Build all 8 per the migration table. For sections whose component already exists, `render` returns it with adapted props, e.g.:
```jsx
// billing → charges section
{ id: 'charges', label: 'Charges & bill layout',
  render: ({ restaurant, refetch, notify }) => (
    <ChargesSettings settings={restaurant?.settings} onSave={() => { refetch(); notify('success', 'Saved'); }} /> ) }
```
For sections whose component is built in later tasks (extracted inline sections + absorbed pages), `render` references a not-yet-created component — import it and leave the section; Tasks 3-5 create those components. To keep THIS task's test green without those files, **stub** the still-missing section components as `() => null` placeholders in `sections/` (Tasks 3-5 replace the bodies), OR include only the already-existing-component sections now and add the rest in their tasks. Choose the placeholder approach: create thin placeholder files so the registry imports resolve + build passes. Gates: `delivery` category gate `(r) => !!r?.settings?.deliveryEnabled || r?.segment === 'cloud_kitchen'`; `general`'s `qsr-counter` section gate `(r) => r?.segment === 'qsr'`; `fast-pos` category gate `(r) => hasPlanFeature(r, 'fastPos')` (import from `config/plans.js`); `notifications`' browser-push section gate `(r) => hasPlanFeature(r, 'push')`.
- [ ] **Step 5: Run** → PASS. **Step 6:** `npm run build`. **Step 7: Commit** — `feat(settings): category registry + gating helper`

---

### Task 2: Two-pane shell + routing

**Files:** Create `SettingsLayout.jsx`, `SettingsRail.jsx`, `SettingsContent.jsx`, `useSettingsToast.js`; Modify `client/src/App.jsx` (route `settings/:category`), `client/src/pages/owner/SettingsPage.jsx` (→ thin wrapper); Test `client/src/pages/owner/settings/__tests__/SettingsLayout.test.jsx`
**Interfaces — Consumes:** Task 1 registry. **Produces:** `<SettingsLayout/>` at `/settings` + `/settings/:category`.

- [ ] **Step 1: Read** `App.jsx` lines ~178 (`<Route path="settings" element={<SettingsPage/>}>`), the `Card`/`PageHeader` UI components, and `RestaurantContext` (`useRestaurant`, `refetchRestaurant`).
- [ ] **Step 2: Write the failing test** — render `SettingsLayout` inside a MemoryRouter at `/settings/billing` with a mocked `useRestaurant` (restaurant with growth plan): assert the rail lists the visible category labels, the **Billing** rail item is active (highlight class/aria-current), and the Billing sections render (find "Charges & bill layout"). At `/settings/zzz` (unknown) it redirects to the first visible category. (Mock the heavy reused components to simple stubs via `vi.mock` so the test is fast.)
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.**
  - `useSettingsToast.js`: `{ toast, notify }` — `notify(type, msg)` sets a `{type,msg}` that auto-clears after 3s; `toast` is the current value.
  - `SettingsLayout.jsx`: `const { restaurant, refetchRestaurant } = useRestaurant()`; `const cats = getVisibleCategories(restaurant)`; read `:category` param (default `cats[0].id`); if param not in `cats`, `<Navigate to={`/settings/${cats[0].id}`} replace/>`. Two-pane flex: `<SettingsRail categories={cats} activeId=… />` + `<SettingsContent category={active} restaurant refetch={refetchRestaurant} notify />`. Wrap in `PageHeader title="Settings"`.
  - `SettingsRail.jsx`: vertical list (`w-56 shrink-0`), each category a `<Link to={`/settings/${c.id}`}>` with its icon + label, active highlighted (`bg-orange-50 text-orange-700 font-semibold` + `aria-current="page"`); `focus-visible:ring`. (Search added in Task 6 — leave a slot.)
  - `SettingsContent.jsx`: renders the active category's visible sections, each in a `<Card>` with the section label `<h2>`; renders the pane toast (`toast`) top-right (absolute, `aria-live="polite"`). Calls each `section.render({restaurant, refetch, notify})`.
  - `App.jsx`: change the settings route to render `SettingsLayout` and add the param route: `<Route path="settings" element={<SettingsLayout/>}/>` + `<Route path="settings/:category" element={<SettingsLayout/>}/>` (keep inside `OwnerLayout`). `SettingsPage.jsx` → `export default function SettingsPage(){ return <SettingsLayout/> }` (or import SettingsLayout directly in App and delete the old body — but keep the file as a thin re-export to avoid touching other imports).
- [ ] **Step 5: Run** → PASS. **Step 6:** `npm run build`. **Step 7: Commit** — `feat(settings): two-pane shell + /settings/:category routing`

---

### Task 3: Extract General + Ordering inline sections

**Files:** Create `sections/BusinessTypeSection.jsx`, `sections/QsrCounterSection.jsx`, `sections/TableSessionsSection.jsx`, `sections/PwaApprovalSection.jsx`; Modify `settingsCategories.jsx` (replace the placeholders), and cut the corresponding JSX+state out of `SettingsPage.jsx`'s old body (now unused — but harvest from git/the original file `SettingsPage` pre-Task-2, or from `git show HEAD~N:...`). Test `client/src/pages/owner/settings/__tests__/generalOrdering.sections.test.jsx`
**Interfaces — Produces:** the 4 section components, each `({restaurant, refetch, notify})`.

- [ ] **Step 1: Read** the original `SettingsPage.jsx` body (from the commit before Task 2, e.g. `git show <pre-task2-sha>:client/src/pages/owner/SettingsPage.jsx`) for: Business type card (~202-216), QSR/Counter settings (~244-320, counter link + kiosk link, `segment==='qsr'`), Dine-in table sessions (~936-1041, `tableSessionIdleTimeoutMinutes` + the `pwaOrderApproval` toggle ~949). Note the state + save handlers (`OperatingHoursSettings` is already a reusable component — register it directly, no extraction).
- [ ] **Step 2: Write the failing test** — render each section with a mocked restaurant + `notify` spy: BusinessType shows the segment name (read-only); TableSessions renders the idle-timeout input + saving it calls the API + `notify`; PwaApproval renders the toggle + flipping it calls the save + `notify`. (Mock axios.)
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** — move the JSX + the relevant `useState` + save handlers from the old SettingsPage body into each component, swapping the page-top `setSuccess/setError` for the injected `notify('success'|'error', msg)` and the local refetch for the injected `refetch`. Register them in `settingsCategories.jsx` (replace placeholders). Keep the existing API calls/fields identical.
- [ ] **Step 5: Run** → PASS. **Step 6:** `npm run build`. **Step 7: Commit** — `feat(settings): extract General + Ordering sections`

---

### Task 4: Extract Fast POS toggles + Billing/Delivery/Notifications/Account inline sections

**Files:** Create `sections/FastPosTogglesSection.jsx`, `sections/ZonePricingSection.jsx`, `sections/DeliveryAreaSection.jsx`, `sections/BrowserPushSection.jsx`, `sections/ActiveSessionsSection.jsx`, `sections/CurrentPlanSection.jsx`; Modify `settingsCategories.jsx`. Test `client/src/pages/owner/settings/__tests__/remaining.sections.test.jsx`
**Interfaces — Produces:** 6 section components `({restaurant, refetch, notify})`.

- [ ] **Step 1: Read** the original SettingsPage body for: Fast POS toggles (~322-403, `fastPos.captureCustomer` + `fastPos.showImages`), Zone pricing (~1127-1224), Delivery area (~562-935, the big radius/pincode/charge/ETA block + delivery link), Browser push (~1042-1086, the push-subscribe button using `ownerPush.js` + `getNotificationPermission`), Active sessions (the `ActiveSessions` inline component ~30-110), Current plan (~1225+). Note `getNotificationPermission`/`subscribeDashboardPush` imports from `utils/ownerPush.js`.
- [ ] **Step 2: Write the failing test** — smoke-render each of the 6 with a mocked restaurant: FastPosToggles shows both toggles + saving calls the API; ActiveSessions lists sessions (mock `getSessions`); CurrentPlan shows the plan name; BrowserPush shows the enable button; DeliveryArea renders the radius/pincode controls; ZonePricing renders. Assert each mounts + its primary control is present (don't re-test every field — these are moved verbatim).
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** — move each block (JSX + state + handlers + the relevant imports) into its component; swap `setSuccess/setError`→`notify`, local refetch→`refetch`. Register in the registry (Fast POS toggles under `fast-pos`; ZonePricing under `billing`; DeliveryArea under `delivery`; BrowserPush under `notifications`; ActiveSessions + CurrentPlan under `account`). Keep API calls identical.
- [ ] **Step 5: Run** → PASS. **Step 6:** `npm run build`. **Step 7: Commit** — `feat(settings): extract Fast POS/Billing/Delivery/Notifications/Account sections`

---

### Task 5: Absorb Kitchen / Payment / Upsell pages + redirects + nav

**Files:** Create `sections/KitchenExtrasSection.jsx`, `sections/PaymentGatewaySection.jsx`, `sections/UpsellSection.jsx`; Modify `settingsCategories.jsx`, `App.jsx` (redirects), `OwnerLayout.jsx` (nav). Test `client/src/pages/owner/settings/__tests__/absorbed.sections.test.jsx` + `client/src/__tests__/settingsRedirects.test.jsx`
**Interfaces — Produces:** 3 section components from the absorbed page bodies.

- [ ] **Step 1: Read** `KitchenSettings.jsx` (its "Enable takeaway" + "Smart KOT Rail" cards — skip its duplicate "Business type" card), `PaymentSettingsPage.jsx` (the gateway/online-payment body), `UpsellSettingsPage.jsx` (the whole body), and the routes in `App.jsx` (`kitchen/settings` ~180, `upsell-settings` ~125, the payment-settings route ~141 — confirm which `/payments` route is the settings one).
- [ ] **Step 2: Write the failing tests** — (a) each absorbed section mounts inside a pane (smoke); (b) redirects: rendering the app at `/kitchen/settings` lands on `/settings/kitchen`, `/upsell-settings`→`/settings/ordering`, payment-settings route→`/settings/billing` (use MemoryRouter + assert the resolved component/heading).
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** — extract each page's content (minus the `PageHeader`/page wrapper) into its section component (reuse the page's existing state/handlers); register: KitchenExtras under `kitchen`, PaymentGateway under `billing`, Upsell under `ordering`. In `App.jsx`, replace the 3 old page routes with `<Navigate to="/settings/<category>" replace/>`. In `OwnerLayout.jsx` nav (line ~65-68): rename the `/settings` link label to `Settings`, and remove the separate `Kitchen settings` link (`/kitchen/settings`) since it's absorbed (it now redirects). (Leave Setup Guide/Room/Aggregator/Connect links untouched.)
- [ ] **Step 5: Run** → PASS + run the existing Kitchen/Payment/Upsell component tests if any (ensure their reused logic still passes). **Step 6:** `npm run build`. **Step 7: Commit** — `feat(settings): absorb Kitchen/Payment/Upsell + redirects + nav`

---

### Task 6: Rail search + filter

**Files:** Modify `SettingsRail.jsx`; Create `client/src/pages/owner/settings/settingsSearch.js` (pure filter); Test `settingsSearch.test.js` + extend `SettingsLayout.test.jsx`
**Interfaces — Produces:** `filterSettings(categories, query)` → `[{ category, matchedSections }]`.

- [ ] **Step 1: Write the failing test** — `filterSettings(cats, 'delivery')` returns the Delivery category (+ matched section labels); `filterSettings(cats, 'gst')` matches the charges/billing section by label; empty query returns all; no-match returns `[]`. Plus: typing in the rail search filters the visible rail items.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `settingsSearch.js`: case-insensitive match on category label + section labels; return categories with their matched sections. In `SettingsRail`: a search `<input>` at the top (inline-SVG search icon, `focus-visible:ring`); local `query` state filters the rendered rail items (and shows matched section sublabels); selecting a result navigates to that category. Empty-state "No settings match" when filtered list is empty.
- [ ] **Step 4: Run** → PASS. **Step 5:** `npm run build`. **Step 6: Commit** — `feat(settings): rail search/filter`

---

### Task 7: Mobile list→detail + inline toast polish

**Files:** Modify `SettingsLayout.jsx`, `SettingsRail.jsx`, `SettingsContent.jsx`; Test extend `SettingsLayout.test.jsx`
- [ ] **Step 1: Write the failing test** — at a narrow viewport (simulate via a prop/class the layout uses, or assert both panes use the responsive classes): on `/settings` (no `:category`) mobile shows the rail (category list) and hides the content; on `/settings/billing` mobile shows the content with a "Back" control that links to `/settings`. (Assert the Back control presence + the responsive `hidden md:flex` / `md:hidden` classes.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — responsive: rail `hidden md:flex` when a category is active on mobile, content full-width; show a `< Back` link (to `/settings`) in the content header on mobile (`md:hidden`). On `/settings` with no param on mobile, show the rail only. Ensure the toast is `aria-live` + positioned within the pane. NO emoji (inline SVG back arrow).
- [ ] **Step 4: Run** → PASS. **Step 5:** `npm run build`. **Step 6: Commit** — `feat(settings): mobile list→detail + toast polish`

---

### Task 8: Verification — registry walk + no-regression
- [ ] **Step 1: Write a registry-walk test** (`settingsMigration.test.jsx`): for a restaurant configured to expose ALL gates (qsr OR a multi-pass: one restaurant per gate), assert every migration-table section id is present across `getVisibleCategories` for some config — i.e. each of: business-type, operating-hours, qsr-counter, table-sessions, pwa-approval, upsell, fast-pos-toggles, category-colours, discount-presets, upi-pos, receipt-designer, keyboard-shortcuts, kot, printer-mode, kitchen-extras, charges, zone-pricing, payment-gateway, delivery-area, notification-sounds, browser-push, current-plan, loyalty, active-sessions — resolves to a registered section. Fail if any is missing.
- [ ] **Step 2: Run** → it should pass (all registered by Tasks 1-5); if any missing, that's a real gap — register it.
- [ ] **Step 3:** Run the full settings test dir + `npm run build`: `cd client && npx vitest run src/pages/owner/settings/ && npm run build`.
- [ ] **Step 4: Commit** — `test(settings): registry-walk migration coverage + verify`

---

## Self-Review (author)
- **Spec coverage:** registry+gating (T1) · shell+routing (T2) · inline General/Ordering (T3) · inline FastPOS/Billing/Delivery/Notifications/Account (T4) · absorb Kitchen/Payment/Upsell + redirects + nav (T5) · search (T6) · mobile + toast (T7) · migration-walk verify (T8). Every migration-table row is created in T1-T5 and asserted in T8.
- **Placeholder scan:** T1 deliberately uses placeholder section files so the registry resolves before T3-T5 fill them — each placeholder is named + replaced in its task (not a vague TODO). Old-route/source line numbers are "read from the pre-Task-2 SettingsPage via git show" — exact ranges given.
- **Type consistency:** registry shape `{id,label,icon,gate,sections:[{id,label,gate?,render({restaurant,refetch,notify})}]}` used T1→T8. `getVisibleCategories(restaurant)`, `filterSettings(categories,query)`, `notify(type,msg)`, `useSettingsToast()→{toast,notify}` consistent throughout. Category ids `general/ordering/fast-pos/kitchen/billing/delivery/notifications/account` fixed in T1 and reused in routes/redirects (T2/T5).
- **Risk:** the big extraction (T3/T4) moves verbatim JSX — the registry-walk (T8) + per-section smoke tests guard against a dropped section; reused components keep their own tests. T5 redirects must match the real current route paths (confirmed at impl from App.jsx).
