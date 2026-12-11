# Superadmin Shell Rework — Design

**Date:** 2026-08-09
**Status:** Design (approved for planning)
**Author:** Sahil + Claude
**Branch / worktree:** `super-admin-rework` (off `test`)
**Builds on:** `2026-03-22-superadmin-panel-design.md` — this spec finishes §9 (Shared UI Framework), which was designed and never implemented.

## Problem

The superadmin panel works, but it was designed for a different company. Its own spec states the assumption: *"Scale context: Early stage — 2 restaurants onboarded, all on trial."* We are well past that, and the decisions that were reasonable at two stores are now the panel's core debt — every list loads every row, and the dashboard aggregates in JS loops.

Layered on top is drift. Navigation facts live in four files that disagree with each other, a shared UI kit exists but is bypassed, and the RBAC the panel advertises does not match the RBAC it enforces. The panel is used daily by a root admin plus a small support/sales team, and it is unusable on a phone.

## Audit findings (2026-08-09, branch `test` @ `fd96cd75`)

Evidence gathered before designing. Each finding maps to a section below.

### Navigation and RBAC

| # | Finding | Location |
|---|---|---|
| N1 | Sidebar is flat — 16 destinations, no grouping — although `AppLayout` already supports collapsible grouped sections with persisted open/closed state | `SuperadminLayout.jsx:8-28` vs `AppLayout.jsx:292-336` |
| N2 | **6 of 16 nav destinations have no `ICON_MAP` entry.** In collapsed-rail mode `renderNavLink` renders only the icon, so these become empty clickable boxes | `AppLayout.jsx:155-173`. Missing: `groups`, `marketing-kits/leads`, `system-health`, `aggregator/health`, `finder-insights`, `whatsapp` |
| N3 | **Mobile has zero navigation.** `MobileBottomNav` returns `null` on empty `tabs`; `SuperadminLayout` passes no `bottomTabs`; the "More" button that opens `MoreSheet` lives *inside* that bar. Desktop sidebar is `hidden md:flex` | `MobileBottomNav.jsx:20`, `AppLayout.jsx:504-543` |
| N4 | Mobile page title always falls back to the brand name — `deriveTitle` only walks `sidebarGroups`, and superadmin passes `sidebarLinks` | `MobileAppBar.jsx:5-17` |
| N5 | Two routes are orphaned from the sidebar, reachable only by typing the URL: `/superadmin/complaints`, `/superadmin/leads` | routed in `App.jsx:246,248` |
| N6 | **Nav is not role-filtered.** Every admin sees all 14 links; role presets grant far less, so support and sales see links that 403 | `SuperadminLayout.jsx:8-28`, `AdminManagementPage.jsx:40-44` |
| N7 | **`finder_analytics` gates 10 routes but is absent from the `Admin.permissions` enum**, so Mongoose rejects it — it can never be granted, making Finder Insights silently root-only | `superadmin.routes.js:68-77` vs `models/Admin.js:16-23` |
| N8 | Three different auth mechanisms across superadmin routes: `requirePermission` (fine-grained), `requireSuperadmin` (coarse — WhatsApp, aggregator), and role tuples | `superadmin.whatsapp.routes.js`, `superadmin.aggregator.routes.js:7` |

Role presets today (`AdminManagementPage.jsx:40-44`):

| Role | Granted | Sees links that will 403 |
|---|---|---|
| `support` | dashboard, restaurants, complaints, alerts, support_queue | Payments, Pipeline, Finder Insights |
| `sales` | dashboard, leads, restaurants | Support, Alerts, Payments, Finder Insights |

### Design system

| # | Finding | Evidence |
|---|---|---|
| D1 | Shared kit has 13 components; superadmin uses Alert×7, Button×6, Card×4, Input×2, PageLayout×1, PageHeader×1. **Zero** use of `EmptyState`, `Skeleton`, `Badge`, `DataView`, `BrandLoader` | — |
| D2 | **27 hand-rolled** `rounded-xl border border-gray-100 bg-white` card divs | across 9 files |
| D3 | **13 files with bespoke spinners**, none using the shared loader | `animate-spin rounded-full border-2` |
| D4 | **4 competing stat-card variants** with incompatible props (`subtitle` vs `subtext`, `icon` vs `accent`, `rounded-2xl p-6` vs `rounded-xl p-5`) | `ui/StatCard.jsx`, `superadmin/StatCard.jsx`, locals in `AdminManagementPage`, `RevenuePage` |
| D5 | **Two charting paradigms** — recharts in 3 files, hand-rolled `style={{width:%}}` bars in 3 others | `DashboardPage.jsx:8` vs `RevenuePage.jsx:86-90` |
| D6 | Double padding — `AppLayout` applies `md:p-8`, `DashboardPage` adds `p-6 lg:p-8` on top | `AppLayout.jsx:533`, `DashboardPage.jsx:81` |

### Data and performance

| # | Finding | Evidence |
|---|---|---|
| P1 | **No pagination anywhere** — server or client. `listRestaurants` has no `.limit()`/`.skip()`; `RestaurantsPage` does no client paging | `superadmin.controller.js`, `RestaurantsPage.jsx` |
| P2 | `getDashboard` loads **every restaurant into memory** and computes MRR, segments, and attention lists in JS loops — no `$facet`, unlike `todayReport.controller.js` | `superadminDashboard.controller.js:20-141` |
| P3 | Dashboard has no time series — orders today vs yesterday only | `superadminDashboard.controller.js:45-57` |
| P4 | Specced in 2026-03-22 and never built: global search (§9.2), top bar with role badge + notification bell (§9.1, §9.4), pagination (§9.3), Audit Log page (model and data exist) | — |

### States and errors

| # | Finding | Evidence |
|---|---|---|
| S1 | Axios interceptor handles 401 (logout) but has **no 403 branch** — permission denial falls through to page-level `.catch(() => setError('Failed to load X'))`, telling the user the system broke when they simply lack access | `api/axiosInstance.js:95-97` |
| S2 | `ProtectedSuperadmin` checks role membership only, never permissions | `components/ProtectedSuperadmin.jsx` |
| S3 | Error copy is ad-hoc per page, mostly "Failed to load X" — no cause, no retry, no distinction between network, permission, and server failure | — |

### Test tooling

| # | Finding |
|---|---|
| T1 | `client/package.json` has **no `test` script**, despite `vitest ^1.6.1` + `@testing-library/react ^16.3.2` installed and 3 superadmin tests existing |
| T2 | Server suite wedged at file 132 of ~269 during baseline. 3 pre-existing failures on `test`, unrelated to superadmin: `analytics.controller internal-punch exclusion`, `brain advisor proxy`, `expenses.controller summary` |

## Goals

- Navigation, icons, permissions, and routes derive from **one registry**, so the N-class findings cannot recur.
- Every admin sees only destinations they can use, and reaching a restricted one explains itself.
- The panel is usable on a phone for support triage.
- Superadmin reads as a **distinct cockpit** — never mistakable for an owner's own dashboard.
- Lists and the dashboard stay fast as stores are added.
- One stat card, one card, one table, one loader, one charting library.

## Non-goals (this spec)

Decomposed into their own spec → plan → implementation cycles. This spec is the shell they all land in.

1. **Live Support Desk** — real-time, claim/release, presence, siren over the existing `SupportTicket` model
2. **Onboarding wizard** — create account + import menu from XLSX, driven from superadmin
3. **Sales CRM** — follow-up forms over the existing lead endpoints
4. **Business telemetry + Feature Adoption** — nightly rollups; reuses approved `2026-07-10-feature-usage-analytics-design.md`
5. **Photo → menu extraction** — vision/LLM pipeline; the only true greenfield piece

Also out of scope: dark mode, owner-side changes, and any change to the three admin roles themselves.

**Finding P3 (no time series on the dashboard) is deliberately deferred**, not dropped. Trends require stored history, which is the telemetry spec's nightly rollup. This spec fixes *how* the dashboard queries (§3.2) and *how* it renders (§2.2); what new metrics it shows arrives with follow-on spec 4. The `$facet` rewrite is shaped so trend facets can be added without re-architecting the endpoint.

### What already exists (do not rebuild)

Established during the audit, so the follow-on specs start from the right place:

- **XLSX/CSV menu import is built** — `connect/parser.service.js` handles `.xlsx/.xls` via exceljs and CSV via csv-parse; `ConnectImport` already has `entityType: 'menu'`; `POST /:restaurantId/menu/onboarding-import-csv` exists. It is owner-side only; the onboarding spec needs to drive it from superadmin, not reimplement it.
- **Ticket claiming is modelled** — `SupportTicket` has `assignedTo`, `assignedToName`, `messages[]`, `priority`, `status`, and an index on `{ assignedTo, status }`. Reply/notes/update endpoints exist. What is missing is real-time.
- **The siren pattern is solved elsewhere** — `notificationSounds.js`, `useAudioUnlock.js`, `useAggregatorRing.js`, `loudTones.test.js`, plus screen-gated socket rooms. The aggregator already rings until acknowledged.
- **Lead follow-up endpoints exist** — `/leads/:id/notes`, `/follow-ups`, `/follow-ups/:id/complete`, `/stage`, `/funnel`.
- **Photo → menu does not exist.** No OCR or vision service; `import_hk_menu.js` is a one-off script.

## 1. Shell — nav registry, IA, RBAC

### 1.1 The nav registry

The single fix for N1–N7. One module — `client/src/config/superadminNav.js` — where each destination declares everything about itself:

```js
{ to: '/superadmin/restaurants', label: 'Restaurants', icon: IconShoppingBag,
  group: 'Stores', permission: 'restaurants', mobileTab: true }
```

Consumed by the sidebar, the mobile tab bar, the icon lookup, the role filter, and the route table. An entry without an icon fails a test; a route outside the registry is unreachable by construction; the permission a link declares is the permission the server enforces.

`ICON_MAP` in `AppLayout.jsx` keeps its owner-side entries; superadmin icons move to the registry and are passed through, so the two apps stop sharing one growing map.

### 1.2 Information architecture

Groups replace the flat 16. `AppLayout` already renders `sidebarGroups` with persisted collapse state — superadmin simply starts passing it.

| Group | Destinations | Arrives later |
|---|---|---|
| Overview | Command Center | |
| Stores | Restaurants, Chains, Marketing Kits | Onboard store (wizard) |
| Support | Queue, **Complaints** *(de-orphaned)*, Alerts | becomes Live Support Desk |
| Growth | Pipeline, **Leads** *(de-orphaned)*, Kit Upsell Leads | CRM follow-up forms |
| Money | Payments, Revenue | |
| Insights | Finder Insights | Business Metrics, Feature Adoption |
| Platform | System Health, Aggregator Health, WhatsApp, **Audit Log** *(new page over existing model)* | |
| Admin | Admins | |

"Create restaurant" and "Create Marketing Kit" leave the sidebar and become primary buttons on their list pages — they are actions, not destinations. Nav noise drops while the actions become more discoverable, in the place you already are when you need them.

### 1.3 RBAC repair

- Add `finder_analytics` to the `Admin.permissions` enum (N7), and reserve keys for the coming modules: `platform_health`, `audit_log`, `business_metrics`.
- Add the same keys to the `PERMISSIONS` list in `AdminManagementPage` so they are grantable in the UI.
- Fold `requireSuperadmin` usages (WhatsApp, aggregator) onto `requirePermission('platform_health')` so one mechanism governs the panel (N8).
- Role presets updated to match the new keys.

### 1.4 Mobile

- Superadmin passes `bottomTabs` — 4 role-primary destinations plus More — which repairs the dead end at N3.
- Support's four differ from sales's four, and they are **derived, not hand-maintained**: each registry entry carries `mobileRank` (an integer, absent = never a tab). The tab bar filters the registry by the caller's permissions, sorts by `mobileRank`, and takes the first four. A support admin therefore surfaces Queue/Alerts/Restaurants/Command Center; a sales admin surfaces Pipeline/Leads/Restaurants/Command Center — from one list, with no per-role arrays to drift.
- `deriveTitle` is fixed to accept groups *or* flat links (N4).
- Triage surfaces (Support, Alerts, restaurant lookup) get real phone layouts. Dense tables (Revenue, Feature Adoption) stay desktop-oriented but remain reachable and readable via horizontal scroll.

### 1.5 Superadmin socket channel

There is currently **zero** socket wiring for superadmin. This spec establishes the room-and-auth pattern only — mirroring the existing `screen:register` gating — with no features riding on it yet. The Live Support Desk spec then inherits a working substrate instead of inventing one mid-feature.

## 2. Design system — the cockpit

### 2.1 Visual identity

Superadmin is where you change *other people's* live stores. It should never look like an owner's own dashboard — that confusion has real operational cost. So: **same typography and components, distinct chrome.**

- **Keep** Inter for UI and IBM Plex Mono for numerals (`tailwind.config.js`), and the existing component kit.
- **Chrome goes cool** — slate/steel neutrals for sidebar, top bar, and page surfaces, against the owner app's warm surfaces.
- **Orange (`primary-500 #f97316`) is reserved for primary actions only**, not chrome. The brand still reads; the context is unmistakable.
- Rejected: the `#1E40AF` blue + Fira Code palette suggested by tooling. It would introduce a third visual language and sideline the recent brand identity refresh. The *structural* recommendation behind it — "Data-Dense Dashboard": KPI cards, tight padding, grid layout, status colours, no ornamentation — is adopted in full.

### 2.2 Consolidation

Mostly deletion. Fixes D1–D6.

| Today | Becomes |
|---|---|
| 4 stat-card variants | one `ui/StatCard` with `trend` and `status` slots |
| 27 hand-rolled card divs | `Card` |
| 13 bespoke spinners, 0 shared loaders | `Skeleton` for content, `BrandLoader` for routes |
| No empty states | `EmptyState` on every list and panel |
| Ad-hoc coloured dots | `Badge` with semantic variants |
| recharts + hand-rolled `%` bars | recharts only |
| Page-level `p-6 lg:p-8` over `AppLayout`'s `md:p-8` | padding owned by `AppLayout` alone |

The superadmin-local `components/superadmin/StatCard.jsx` is deleted; `ui/StatCard.jsx` absorbs its `accent` behaviour as a `status` prop.

### 2.3 Density and tables

Superadmin runs a tighter scale than the owner app — 8px rhythm, compact rows, `tabular-nums` on every numeric column. The owner dashboard serves a busy operator at a counter; this serves someone scanning fifty stores.

One shared table component, replacing the bespoke tables in Restaurants, Payments, Leads, and Support:

- sticky header; sortable columns with `aria-sort`
- row hover; `overflow-x-auto` wrapper so it never breaks the viewport
- multi-select with a bulk action bar
- server-side pagination against the §3.1 contract
- a real empty state

### 2.4 Status semantics

Green / amber / red mean healthy / needs attention / broken, platform-wide, and are **always** paired with an icon or text so colour is never the only signal.

## 3. Data contracts and performance

### 3.1 Pagination contract

Every list endpoint accepts `?page&limit&sort&q` and returns:

```json
{ "items": [], "total": 0, "page": 1, "limit": 50 }
```

Adopted by Restaurants, Payments, Leads, Support, Alerts, and Audit Log. This is the fix for P1 and the precondition for one shared table component driven by one client hook. Default `limit` 50; hard server cap 200.

### 3.2 Dashboard aggregation

`getDashboard` is rewritten from JS loops to a single `$facet` pipeline, following the pattern `todayReport.controller.js` already established here (P2). **The response shape is preserved**, so the query rewrite and the UI rework stay independent and separately reviewable.

### 3.3 Global search

`GET /superadmin/search?q=` across restaurants, orders, complaints/tickets, and leads — 5 results per category, grouped in the response, permission-filtered per caller. Specced in 2026-03-22 §9.2 and never built (P4). It lands in the new top bar and is the largest day-to-day speed win for support, who currently must guess which list a thing lives in.

### 3.4 Badge counts

One lightweight endpoint feeding sidebar and notification-bell counts, so nav badges do not each fire their own query.

## 4. States — loading, empty, error, forbidden

### 4.1 Permission-aware routing

The registry already declares each destination's permission, so it becomes the source for both concerns:

- destinations you cannot use **do not render** in the sidebar (N6)
- reaching one by direct URL renders a **forbidden page** — "You don't have access to Payments. Ask a root admin." — not a 403 toast and not a fake error (S1, S2)

`ProtectedSuperadmin` is extended from a role check to a permission check.

### 4.2 A 403 branch in the interceptor

Added alongside the existing 401-logout path, so permission denial is a distinct recognisable condition everywhere rather than collapsing into generic failure (S1).

### 4.3 Four canonical states

Every data surface implements all four:

| State | Treatment |
|---|---|
| Loading | `Skeleton` shaped like the eventual content — no spinners, no layout shift |
| Empty | `EmptyState`: what is missing and the action that fixes it |
| Error | Cause + recovery + retry — never bare "Failed to load X" |
| Forbidden | What is restricted, and who can grant it |

### 4.4 Error copy standard

State the cause and the way out. *"Couldn't reach the finder service — retry, or check System Health"* replaces *"Could not load"* (S3).

### 4.5 Destructive actions

Suspending a store, deleting a payment, and dismissing an alert currently fire immediately. Irreversible actions get a confirmation dialog; reversible ones get an undo toast.

### 4.6 Offline

The interceptor already queues writes and serves cached reads, and `OfflineBanner` exists. Superadmin inherits it deliberately: reads degrade to cache with a visible marker; **writes are blocked with a clear reason** rather than silently queued against someone else's live store.

## 5. Testing and rollout

### 5.1 Structural tests

Two tests carry most of the value, because they make these bug classes unrepeatable rather than merely fixed:

- **Permission matrix test** — assert every key used in `requirePermission(...)` across route files exists in the `Admin.permissions` enum, then walk each role × each endpoint asserting 200/403. Would have caught N7 on the day it was introduced.
- **Nav registry test** — every entry has an icon, a valid permission, and a route that exists; every superadmin route appears in the registry. Prevents N2 and N5 from returning.

### 5.2 Other coverage

- Pagination contract tests per endpoint (shape, cap, sort).
- `$facet` parity test asserting the rewritten dashboard matches the current response shape.
- Component tests for the four states.
- Client gets a real `test` script wired to vitest (T1).

### 5.3 Rollout

The per-store flag pattern does not apply — `Restaurant.flags` is restaurant-scoped and superadmin is not. Gate on the admin instead: a per-`Admin` opt-in (`Admin.prefs.superadminV2`). Flip yourself first, then support and sales once proven, then delete the flag and the v1 chrome. Same spirit as the standing flag-gate rule, different axis.

### 5.4 Phasing

Each phase leaves the panel working.

| Phase | Ships | Visible to users? |
|---|---|---|
| 1 | Nav registry, RBAC repair, permission + registry tests | Yes — dead links stop 403-ing |
| 2 | Pagination contract, `$facet` dashboard, global search, badge counts | Yes — faster, no redesign |
| 3 | Cockpit shell + shared components, behind per-admin flag | Opt-in only |
| 4 | Page-by-page migration onto shell + shared table | Opt-in only |
| 5 | Flag removed, v1 chrome deleted | Everyone |

Phases 1 and 2 are pure wins with no visual churn, and are worth shipping even if the redesign is later re-prioritised.

### 5.5 Verification caveat

The server suite wedged at file 132 of ~269 during baseline (T2). Run it in batches during implementation rather than as one 269-file invocation. The three pre-existing failures listed in T2 must not be attributed to this work.

## Risks

- **Migrating 20 routes page-by-page risks a long-lived half-migrated state.** Mitigated by the per-admin flag: v1 stays default until phase 5, so a partially migrated panel is only ever seen by opted-in admins.
- **Folding `requireSuperadmin` into `requirePermission`** changes access for WhatsApp and aggregator routes. The permission matrix test must be written *before* that change, so the before/after difference is explicit rather than discovered in production.
- **`$facet` rewrite could drift from current numbers.** The parity test pins the response shape; values should be spot-checked against production for one day before phase 2 ships.
