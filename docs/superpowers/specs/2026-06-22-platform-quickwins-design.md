# Platform Quick-Wins — Design Spec

**Date:** 2026-06-22 · part of **Slice 5** (the contained items). Two independent owner-side improvements: a **collapsible sidebar** (G4) and an **expense report** (G2). Both are mostly client work; the expense aggregation already exists server-side.

> **Deferred to its own later slice (recorded):** operating hours + **business-day reporting cutover** (a configurable "business day starts at" time that shifts all report date boundaries off calendar-midnight). It's cross-cutting (touches the shared `dateRangeInTz` util used by Today's Report / P&L / GST / expenses) and **opt-in** — default `00:00` keeps today's exact behavior. Not built here.

---

## G4 — Collapsible sidebar (desktop mini rail)

**Current state:** the sidebar (`client/src/components/ui/AppLayout.jsx`) is already responsive — desktop fixed-open `w-64`; mobile is a drawer (hamburger + overlay). `AppLayout` already imports per-route `Icon*` components and renders icon + label per nav item.

**Add:** a desktop **collapse toggle** that shrinks the sidebar to an **icon-only mini rail**.
- A toggle control in the desktop sidebar (header or footer) flips `sidebarCollapsed`.
- **Collapsed:** sidebar width `w-64 → w-16` (icon-only); nav **labels hidden**, **icons remain** with a **tooltip** (`title`/`aria-label`) showing the label; the main content padding adapts (`md:pl-64 → md:pl-16`). **Expanded** = today's behavior.
- **Persist** `sidebarCollapsed` in `localStorage` (key `tableos-sidebar-collapsed`), read on mount so it survives reloads.
- **Collapsible parent sections (accordion):** the sidebar is organized into named groups (`NAV_GROUPS` in `OwnerLayout.jsx`: Live, Menu & Spots, Business, Team, Guests, Settings, + segment groups). Make **each section header collapsible** — clicking a section title toggles its child links open/closed (with a rotating chevron). **Per-section** open/closed state is **persisted in localStorage** (e.g. key `tableos-sidebar-sections`), so each owner's layout sticks across reloads. This applies in the **expanded** sidebar; in the collapsed mini-rail every item shows as an icon (no section accordion).
- **Mobile drawer behavior is unchanged** (the whole-sidebar mini-rail collapse is desktop-only; the drawer stays full-width with labels — though section accordions may also apply there).
- **Icons — fill the gaps:** `AppLayout` maps per-route `Icon*` components, but several nav routes currently have **no icon** (e.g. Today's prep, Service slots / Shift hours, Brain, Menu Doctor, Menu Intelligence, Offers, Inventory, Reports, Expenses & Withdrawal, Payments, Upsell settings, and any others). **Add a real, distinct inline-SVG icon for every nav item that lacks one** — so EVERY item shows a proper icon in **both** the expanded sidebar and the collapsed rail (no first-letter/generic fallbacks). First audit the nav list (`OwnerLayout.jsx` routes) against the existing `Icon*` map to find the missing ones, then add matching icons. The collapsed rail then shows each item's real icon + a tooltip label.

**Files:** `client/src/components/ui/AppLayout.jsx` (state + toggle + widths + collapsed render + the route→icon map) + the `Icon*` icon component file(s) (add the new icons). No server change.

**Testing (vitest):** toggling collapse adds the collapsed classes (rail width) + hides labels + keeps the toggle reachable; the state persists to `localStorage`; expanding restores labels; **every rendered nav item has an icon element** (no iconless items) in both states; **clicking a section header collapses/expands that section's links** and the per-section state persists.

---

## G2 — Expense report

**Current state:** the Expenses feature shipped (`/expenses` Ledger list). A server aggregation **already exists**: `GET /restaurants/:rid/expenses/summary` (`expenses.controller.js`, `requireBilling`) returns a `$facet` of `byType`, `byMode`, `byCategory` (names hydrated), `bySpentBy`, and `grand`, filtered to non-voided + approved within a date range. It is **not exposed on the client** yet. The `Expense` model has `type` (expense/withdrawal/deposit), `amount`, `occurredAt`, `category→ExpenseCategory`, `paymentMode` (cash/upi/card/bank/credit), `spentBy`, `approval`.

**Add:** an owner **Expense Report** view.
- **Server:** confirm `/expenses/summary` accepts a date range (`from`/`to` query params, restaurant-timezone aware via the existing date util). If it doesn't already, add `from`/`to` parsing (mirror how other reports parse a range). No new aggregation — reuse the facet.
- **Client:** a **Report** view in the expenses area (a tab on the Expenses page, or a `/reports/expenses` route under the reports hub — follow the existing pattern; the P&L lives at `/reports/pnl`). It has:
  - a **date-range picker** (from / to; default e.g. this month),
  - the **grand total** (+ count),
  - breakdowns: **by category**, **by payment mode**, **by type** (expense/withdrawal/deposit), and **top spenders** (`bySpentBy`),
  - **CSV export** (client-side, built from the summary data — a flat rows-by-category/mode CSV).
- Auth/gating: same as the expenses ledger (`requireBilling`; roles owner/manager/cashier/accountant).

**Files:** `server/src/controllers/expenses.controller.js` (date-range params if missing) + route; `client/src/` new ExpenseReport page/tab + an api helper; reuse existing CSV/download util if one exists.

**Testing:**
- **Server (node --test + mongodb-memory-server):** the summary endpoint returns the expected facet for a date range, filtered to approved + non-voided (seed a few Expenses across categories/modes/types + a date outside the range + a voided one → assert totals/breakdowns).
- **Client (vitest):** the report page renders the grand total + category/mode/type breakdowns from a mocked summary; CSV export produces rows for each category.

---

## Constraints

- **NO emoji** — inline SVG / existing client icon conventions.
- `restro`/other segments unaffected (these are global owner-side improvements).
- Client tests under node 22 x64; server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`.

## Open decisions (resolve in planning)
- Expense Report location: a tab on the existing `/expenses` page vs a `/reports/expenses` route — pick whichever matches the existing pattern (P&L is under `/reports`, so `/reports/expenses` is likely consistent).
- The collapse toggle's exact placement (sidebar header vs a header button) — pick what fits `AppLayout`'s current chrome.
