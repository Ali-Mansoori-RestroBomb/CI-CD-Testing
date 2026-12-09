# Platform Quick-Wins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A collapsible owner sidebar (real icons for every nav item + collapsible parent sections + a desktop icon-only mini-rail, all persisted) and an Expense Report page (date range → existing `/expenses/summary` → breakdowns + CSV).

**Architecture:** Sidebar work is all in `client/src/components/ui/AppLayout.jsx` (the desktop + mobile sidebar render) using the `NAV_GROUPS` defined in `client/src/layouts/OwnerLayout.jsx`; three independently-testable additions (icons, section accordion, mini-rail) persisted via `localStorage`. The expense report reuses the existing `GET /expenses/summary` facet aggregation — Task 4 ensures it accepts a `from`/`to` range, Task 5 adds the owner page + CSV.

**Tech Stack:** React + Vite + Tailwind (client); Node ESM + Mongoose (server); tests = Vitest (client, node 22 x64) + `node --test` + mongodb-memory-server (server).

## Global Constraints

- **NO emoji** — inline SVG only; match the existing `Icon*` component style in `AppLayout.jsx`.
- Sidebar persistence keys: mini-rail collapse `tableos-sidebar-collapsed`; per-section open state `tableos-sidebar-sections`.
- **Every nav item must render an icon** in both expanded and collapsed states (no first-letter/generic fallback — add real icons for missing routes).
- Mobile drawer behavior unchanged by the mini-rail collapse (desktop-only); section accordion may apply in the drawer too.
- Expense report reuses `GET /restaurants/:restaurantId/expenses/summary` (no new aggregation); auth `requireBilling`, roles owner/manager/cashier/accountant; CSV is client-side.
- Client tests under node 22 x64 (`npx vitest run`), each client task ends with `npm run build` passing; server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`.
- Do NOT commit `sdd/` scratch files.

---

## File Structure

- `client/src/components/ui/AppLayout.jsx` — sidebar render: add icons map coverage (Task 1), section accordion (Task 2), mini-rail collapse (Task 3).
- `client/src/layouts/OwnerLayout.jsx` — `NAV_GROUPS` (read-only reference; may add per-link `icon` keys if that's how icons are mapped).
- `server/src/controllers/expenses.controller.js` — `expensesSummary` date-range params (Task 4).
- `client/src/pages/owner/ExpenseReportPage.jsx` (new) + route + an api helper — the report (Task 5).

---

### Task 1: Sidebar — real icon for every nav item

**Files:**
- Modify: `client/src/components/ui/AppLayout.jsx` (the route→icon map + the `Icon*` components, or wherever icons are defined/imported)
- Modify (maybe): `client/src/layouts/OwnerLayout.jsx` (add `icon` keys to `NAV_GROUPS` links if that's the mapping mechanism)
- Test: `client/src/components/ui/__tests__/sidebarIcons.test.jsx`

**Interfaces:**
- Produces: every nav route in `NAV_GROUPS` resolves to a real inline-SVG icon when the sidebar renders.

- [ ] **Step 1: Audit** — read `AppLayout.jsx` to see how icons are mapped to routes (a `Icon*` import set + a `to`→icon lookup, or an `icon` field per nav link). List the `NAV_GROUPS` routes (`OwnerLayout.jsx:30+`) that currently have NO icon (e.g. `/prep-today`, `/menu/upsell`, `/upsell-settings`, `/menu/intelligence`, `/menu/service-slots`, `/offers`, `/brain`, `/menu-doctor`, `/inventory`, `/reports`, `/expenses`, `/payments`, and any others).

- [ ] **Step 2: Write the failing test**

```jsx
// client/src/components/ui/__tests__/sidebarIcons.test.jsx
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// Mount the sidebar the same way an existing layout test does — read
// client/src/layouts/__tests__/navNoSpotMap.test.jsx for the providers
// (RestaurantContext, auth store) + how it renders the nav for a segment.
import AppLayout from '../AppLayout.jsx';

// Render the owner layout for an 'owner' user / a segment that shows the most items.
// Then: every rendered sidebar nav link (role link inside <nav>/<aside>) must contain an <svg>.
it('every sidebar nav item renders an icon', () => {
  // ...mount per the existing layout-test pattern...
  const links = /* query all nav links in the sidebar */ [];
  expect(links.length).toBeGreaterThan(5);
  for (const link of links) {
    expect(link.querySelector('svg')).toBeTruthy();
  }
});
```

(Use the REAL mount/provider pattern from `client/src/layouts/__tests__/navNoSpotMap.test.jsx`. The assertion is the contract: each sidebar nav link contains an `<svg>`.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/components/ui/__tests__/sidebarIcons.test.jsx` — Expected: FAIL (some items render no svg).

- [ ] **Step 4: Implement** — add new inline-SVG `Icon*` components (matching the existing ones' signature/size) for each missing route and wire them into the route→icon map so every `NAV_GROUPS` link has a distinct icon. Keep icons simple + semantically sensible (e.g. a clipboard for prep, a clock for service slots/shift hours, a chart for analytics/reports, a wallet for expenses, a card for payments, a brain/bulb for Brain, a flask/stethoscope for Menu Doctor, a box for Inventory, a tag for Offers). NO emoji.

- [ ] **Step 5: Run the test — pass.** `npm run build`.

- [ ] **Step 6: Commit** — `feat(sidebar): real icon for every nav item`

---

### Task 2: Sidebar — collapsible parent sections (accordion)

**Files:**
- Modify: `client/src/components/ui/AppLayout.jsx` (section header render)
- Test: `client/src/components/ui/__tests__/sidebarSections.test.jsx`

**Interfaces:**
- Consumes: the sidebar render (Task 1). Produces: each `NAV_GROUPS` section header is a toggle button; clicking it hides/shows that section's links; per-section open state persists in `localStorage` key `tableos-sidebar-sections` (a `{ [sectionName]: boolean }` map).

- [ ] **Step 1: Write the failing test** — mount the sidebar (same pattern); find a section header (e.g. "Business") rendered as a button with `aria-expanded`; assert its child links (e.g. "Inventory") are visible; click the header; assert the child links are now hidden and `aria-expanded="false"`; assert `localStorage.getItem('tableos-sidebar-sections')` reflects the section closed. Re-mount and assert the section starts collapsed (persisted).

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement** — render each section's title as a `<button aria-expanded={open}>` with a rotating chevron SVG; keep a `openSections` state initialized from `localStorage['tableos-sidebar-sections']` (default all open); toggling updates state + persists; render the section's links only when open. Default-open when no stored value. Sections stay accessible (keyboard-focusable button).

- [ ] **Step 4: Run — pass.** `npm run build`.

- [ ] **Step 5: Commit** — `feat(sidebar): collapsible parent sections (persisted)`

---

### Task 3: Sidebar — desktop mini-rail collapse

**Files:**
- Modify: `client/src/components/ui/AppLayout.jsx` (collapse state + toggle + widths + collapsed render)
- Test: `client/src/components/ui/__tests__/sidebarCollapse.test.jsx`

**Interfaces:**
- Consumes: the sidebar render (Tasks 1-2). Produces: a desktop collapse toggle flips `sidebarCollapsed` (persisted in `localStorage` key `tableos-sidebar-collapsed`); collapsed = the sidebar is an icon-only rail (`w-16`), labels hidden, icons + `title`/`aria-label` tooltips remain, and the main content padding adapts (`md:pl-64` ↔ `md:pl-16`). Expanded = today's behavior. Mobile drawer unchanged.

- [ ] **Step 1: Write the failing test** — mount the layout; find the collapse toggle button (`aria-label="Collapse sidebar"` / "Expand sidebar"); assert a nav label (e.g. "Dashboard" text) is visible; click the toggle; assert the desktop sidebar container now has the collapsed rail width class (`w-16`) and the nav label text is hidden (icon + tooltip remain — `title`/`aria-label` still "Dashboard"); assert `localStorage.getItem('tableos-sidebar-collapsed')` is set; re-mount and assert it starts collapsed.

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement** — add `sidebarCollapsed` state initialized from `localStorage['tableos-sidebar-collapsed']`; a toggle button (`aria-label` toggling Collapse/Expand sidebar) in the desktop sidebar chrome; when collapsed apply the rail width (`md:w-16` vs `md:w-64`), hide labels (keep `<svg>` + a `title`/`aria-label` per item), and switch the main wrapper padding (`md:pl-16` vs `md:pl-64`); persist on toggle. When collapsed, section headers collapse to just the toggle/icons (no accordion text). Mobile drawer (`md:hidden`) untouched.

- [ ] **Step 4: Run — pass.** Re-run the Task 1 + Task 2 sidebar tests (no-regression). `npm run build`.

- [ ] **Step 5: Commit** — `feat(sidebar): desktop icon-only mini-rail collapse (persisted)`

---

### Task 4: Expense summary — date range params

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (`expensesSummary`)
- Test: `server/src/controllers/expensesSummary.test.js`

**Interfaces:**
- Produces: `GET /restaurants/:rid/expenses/summary?from=ISO&to=ISO` filters `occurredAt` to `[from, to)` (restaurant-tz aware via the existing date util if used elsewhere), still excluding voided + non-approved, and returns the facet `{ byType, byMode, byCategory, bySpentBy, grand }`.

- [ ] **Step 1: Read `expensesSummary`** (`expenses.controller.js:~172`) — confirm whether it already parses `from`/`to` (the `$match` filters a date range). If it already does, the task is a guard test; if not, add `from`/`to` parsing mirroring how another report controller parses a range (e.g. `todayReport`/`pnl` use a date util — reuse it).

- [ ] **Step 2: Write the test** — seed a Restaurant + an `ExpenseCategory` + several `Expense` docs: 2 in range (different categories/modes/types), 1 outside the range, 1 voided in range, 1 pending(unapproved) in range. Call `expensesSummary` with `from`/`to` covering only the 2 valid ones; assert `grand.total`/`count` reflect ONLY the 2 (voided + unapproved + out-of-range excluded), and `byCategory`/`byMode`/`byType` breakdowns match. Read `Expense.js` + `ExpenseCategory.js` for the exact required fields when seeding.

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/expensesSummary.test.js` — Expected: FAIL if range/filters wrong (or PASS as a guard if already correct — say which in the report).

- [ ] **Step 4: Implement (only if needed)** — add/fix `from`/`to` parsing + the `$match` so the date range + voided + approved filters are correct.

- [ ] **Step 5: Run — pass.**

- [ ] **Step 6: Commit** — `feat(expenses): summary accepts from/to date range (+test)`

---

### Task 5: Expense Report page (client) + CSV

**Files:**
- Create: `client/src/pages/owner/ExpenseReportPage.jsx` + an api helper (in `client/src/api/`)
- Modify: `client/src/App.jsx` (route, e.g. `/reports/expenses`) + the reports nav/hub if there is one
- Test: `client/src/pages/owner/__tests__/expenseReport.test.jsx`

**Interfaces:**
- Consumes: `GET /expenses/summary?from&to` (Task 4). Produces: a report page — date-range picker → fetch summary → render grand total + breakdowns (by category, by payment mode, by type, top spenders) + a CSV export button.

- [ ] **Step 1: Read** the existing reports pattern (`/reports/pnl` page + how `/reports` hub/routes are structured in `App.jsx` + any `ReportsLayout`) and an existing CSV/download helper if one exists (P&L has CSV export — reuse its download util). Pick the `/reports/expenses` route to match P&L.

- [ ] **Step 2: Write the failing test** — render `ExpenseReportPage` with axios mocked to return a summary `{ grand:{total:500,count:3}, byCategory:[{_id, name:'Rent', total:300, count:1},{name:'Gas', total:200, count:2}], byMode:[{_id:'cash', total:500, count:3}], byType:[{_id:'expense', total:500, count:3}], bySpentBy:[{_id:{name:'Ravi'}, total:500, count:3}] }`. Assert the grand total ₹500 renders, the category rows "Rent"/"Gas" with their amounts render, and clicking "Export CSV" produces CSV text containing the category rows (assert via a stubbed download util / a generated string).

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/__tests__/expenseReport.test.jsx` — Expected: FAIL.

- [ ] **Step 4: Implement** — the page: a from/to date picker (default this month — compute first-of-month → today), a fetch-on-range-change calling the api helper, render the grand total + four breakdown tables (category/mode/type/top-spenders) using the existing client table/card styling, and a CSV export (flatten the breakdowns into rows `section,label,amount,count` and download via the existing util or a Blob). Gate the page route to owner/manager/cashier/accountant. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.

- [ ] **Step 6: Commit** — `feat(reports): Expense Report page (breakdowns + CSV)`

---

### Task 6: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/expensesSummary.test.js` — pass.
- [ ] Client: `cd client && npx vitest run src/components/ui/__tests__/sidebarIcons.test.jsx src/components/ui/__tests__/sidebarSections.test.jsx src/components/ui/__tests__/sidebarCollapse.test.jsx src/pages/owner/__tests__/expenseReport.test.jsx` — all pass; then `npm run build` — clean.
- [ ] Manual smoke (optional, dev): every sidebar item has an icon; collapse a section → its links hide + persists on reload; collapse the whole sidebar → icon rail with tooltips, main widens, persists; open `/reports/expenses` → pick a range → see breakdowns → export CSV.
- [ ] Commit any fixes: `test(platform): quick-wins verification`.

---

## Self-Review notes (author)

- **Spec coverage:** G4 sidebar = icons (Task 1) + section accordion (Task 2) + mini-rail collapse (Task 3); G2 expense report = summary date-range (Task 4) + report page/CSV (Task 5); verification (Task 6). Operating hours + business-day cutover are explicitly OUT (deferred slice).
- **Decisions:** expense report route `/reports/expenses` (matches P&L); collapse persistence keys named in Global Constraints.
- **Risk:** all three sidebar tasks edit the same `AppLayout.jsx` render — they're ordered (icons → sections → mini-rail) and each re-runs the prior sidebar tests for no-regression. Each task's Step 1 reads the real AppLayout render + the existing layout-test mount pattern (`navNoSpotMap.test.jsx`) so the tests mount correctly. The mini-rail's collapsed state must still render icons (Task 1) and not break the accordion (Task 2).
