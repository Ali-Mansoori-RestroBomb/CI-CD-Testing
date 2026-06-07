# Finder Event Moat + Superadmin Insights — Design

**Date:** 2026-06-05
**Status:** Design (pending user review)
**Branch:** `feat/restaurant-finder-v0`

## Problem & goal

The defensible asset in F&B discovery is **structured intent + behavior data** nobody else has — and it's the one thing you can't backfill later. The Finder already captures most of it but doesn't yet turn it into *moat assets* or let anyone *see* it.

**Current state (verified):**
- The PWA fires ~40 client events into `finder_events` (Supabase): full search funnel, `concierge_*` (10), `group_*` (6), shares, `login_*`, `coverage_miss`, etc. Columns: `device_id, session_id, event_type, restaurant_id, area, cuisines, query, props, source, created_at`. Service-role write, RLS, 90-day retention.
- Every `/recommend` writes a **server-authoritative** `finder_recommendation_log` row: `query_struct` (JSONB parsed intent — dish/cuisine/area/vibe), `raw_query`, `candidate_ids`, `chosen_id`, `backup_ids`, `scores`, `confidence` (`verified|community-light|public-only|low-match`), `created_at`. (Migration 00014 handles `no_match`.)
- `finder_feedback_events`, `finder_restaurant_stats`, KPI views (00013), retention (00020), RLS (00011/15/16) exist. Admin endpoint `GET /finder/admin/kpi` gated by `x-finder-admin-token` (env `FINDER_ADMIN_TOKEN`).

**Gaps for a moat:** (1) `recommendation_log` is **not joinable** to `finder_events` (no shared key) → can't connect intent to outcome; (2) concierge turns aren't persisted to the session log; (3) no aggregation layer turning raw events into the four assets; (4) **no dashboard UI** to see any of it.

**Goal — serve all four moat purposes** the owner selected: **unmet-demand/supply intelligence · merchant proof ("we sent you N") · product/ranking training data · consumer funnel/retention** — plus standard product metrics (active/returning users, traffic averages), all visible in a superadmin dashboard.

## Architecture (follows existing patterns; verified end-to-end)

Node has **no Supabase access** — all finder data flows through the brain. So:

```
client/ FinderInsightsPage (recharts; tabs)
  → api.get('/superadmin/finder/<section>')        [JWT cookie + requirePermission('finder_analytics')]
  → Node superadmin.routes.js → finderInsights.controller.js
  → brainClient.getWithAdmin('/finder/admin/<section>')   [forwards x-finder-admin-token]
  → brain finder.py /finder/admin/*  (Depends(_require_admin), env FINDER_ADMIN_TOKEN)
  → admin.py aggregation fns → Supabase finder_* views
```

Reuses: the `brain.routes.js → brainClient` proxy pattern, the `_require_admin`/`FINDER_ADMIN_TOKEN` gate, `requirePermission` superadmin gating, and **recharts v3.8.1 (already a `client/` dependency)**. Mirrors `DashboardPage.jsx` for the UI.

## Phase 1 — Data layer (the moat)

### 1a. Join spine (non-disturbing — server-only, no response/client change)
- **Migration:** add nullable `device_id TEXT`, `session_id TEXT` to `finder_recommendation_log` + index on `session_id`.
- **Writer change:** where the log row is written (the recommend service already receives `x_finder_device_id` and `req.sessionId`), persist both. No `/recommend` response change, no client change.
- Enables `recommendation_log ⋈ finder_events ON session_id` → intent↔outcome.

### 1b. Capture gaps (both already have device_id/session_id in scope)
- **Concierge → session:** persist each concierge turn (query + pick) to the session log, same as `/recommend` does.
- **`unmet_demand` marker:** on `no_match`/`coverage_miss`, ensure the `recommendation_log` row (or a `finder_events` row) carries the parsed `query_struct` so unmet demand is queryable by dish/cuisine/area/vibe.

### 1c. Aggregation views (Supabase migration — the four assets + standard metrics)
All are SQL views (or matviews if heavy) over `finder_events` and `finder_recommendation_log`:

- **`finder_v_overview`** (Overview tab): DAU/WAU/MAU (distinct `device_id` by day/week/month); returning users (`device_id` on ≥2 distinct days) + D1/D7 retention; traffic (searches/day, sessions/day, **avg session length** = `max-min(created_at)` per `session_id`, avg searches/session, by-hour, by-area); funnel (`search_submitted → restaurant_viewed → im_going → i_went_here`) + no-match rate.
- **`finder_v_demand_gap`** (unmet demand): from `recommendation_log`, unnest `query_struct` dimensions (area, `cuisine_tokens`, `signature_dish_tokens`, occasion/vibe) × `confidence`; unmet = high volume ∧ (`low-match` | `no_match`) share.
- **`finder_v_restaurant_demand`** (merchant proof): per `restaurant_id` per period — shown (from `candidate_ids`/`chosen_id`), `restaurant_viewed`, `im_going`, `i_went_here`.
- **`finder_v_search_intel`** (search intelligence): top `raw_query`, top parsed cuisines/dishes/areas, confidence distribution, language split.
- **`finder_v_conversion`** (training/quality): `recommendation_log ⋈ finder_events ON session_id` → conversion (viewed/im_going/went) by `confidence` and by parsed intent. The training-pair export is this view at row grain.
- **`finder_v_concierge`, `finder_v_group`**: concierge funnel (`opened→message→pick→reject`) and group funnel (`start→created→joined→voted→decided→solved`).

### 1d. Brain admin endpoints (`admin.py` fns + `finder.py` routes, all `Depends(_require_admin)`)
One per section: `GET /finder/admin/overview`, `/demand-gap`, `/restaurant-demand`, `/search-intel`, `/conversion`, `/concierge-group`. Each accepts a `?days=` window (default 30), reads its view via the existing `supabase_client`, returns JSON. Mirrors `kpi_summary()`'s `_safe(view, default)` pattern (degrades to empty on missing view).

### 1e. Node proxy
- **`brainClient.js`:** add a helper that issues a GET with header `x-finder-admin-token: process.env.FINDER_ADMIN_TOKEN` (current `get()` forwards no headers). Returns `null` on failure (existing convention).
- **`server/src/controllers/finderInsights.controller.js`:** one handler per section → calls the matching brain endpoint → `502` if `null`.
- **`server/src/routes/superadmin.routes.js`:** `router.get('/finder/<section>', ...requirePermission('finder_analytics'), finderInsights.<section>)`. Add `finder_analytics` to the permission set (root bypasses).

## Phase 2 — Superadmin dashboard UI (`client/`)

- **`client/src/pages/superadmin/FinderInsightsPage.jsx`** — a **single page with internal tabs** (not one long scroll): **Overview · Demand Gap · Restaurant Demand · Search Intelligence · Concierge & Group**. Each tab lazy-loads its own `/superadmin/finder/<section>` endpoint on first open. The `/conversion` endpoint is **not its own tab** — its data surfaces inside **Overview** (funnel + conversion-by-confidence) and **Search Intelligence**; so the five tabs map to `overview, demand-gap, restaurant-demand, search-intel, concierge-group`, with `overview` and `search-intel` additionally pulling `/conversion`. recharts for charts (bars/lines/pie), metric cards + tables mirroring `DashboardPage.jsx`. A shared window selector (7/30/90 days).
- **Route:** add `<Route path="finder-insights" element={<FinderInsightsPage />} />` under `SuperadminLayout` in `App.jsx`.
- **Nav:** add `{ to: '/superadmin/finder-insights', label: 'Finder Insights' }` in `SuperadminLayout.jsx`.
- **Gate:** `ProtectedSuperadmin` (client) + `requirePermission('finder_analytics')` (server).

## Data model changes
- `finder_recommendation_log`: + `device_id TEXT`, + `session_id TEXT` (nullable), + index on `session_id`.
- New Supabase views in 1c (no new base tables).
- New permission string `finder_analytics`.

## Honest caveats (baked in)
- **Client events are consent-gated** (analytics consent) → active/returning/traffic are a slight *undercount*. We make `app_open`/`session_start` a **consent-light pseudonymous ping** (no PII beyond the existing `device_id`) so traffic counts stay trustworthy. The moat-critical *intent* (recommendation_log) is server-authoritative regardless.
- **Pre-launch the dashboard will look empty** (only ~20 test events + ~1,100 rec-log rows today). That's expected — the value lands with traffic. The views + dashboard must render gracefully on near-zero data (no divide-by-zero, empty-state UI).

## Testing
- **Brain (pytest):** each `admin.py` aggregation fn returns the right shape on seeded rows + an empty default when the view is missing/empty; the `unmet_demand` marker carries `query_struct`; concierge turn persists to the session log.
- **SQL:** each view returns expected rows on a small seeded fixture (DAU distinct-count, returning ≥2 days, session-length math, funnel counts, demand-gap grouping, conversion join on `session_id`).
- **Node:** controller returns `502` when brain returns `null`; route is `requirePermission`-gated (401/403 without superadmin).
- **client:** `FinderInsightsPage` renders each tab, lazy-fetches on tab open, shows empty-states on zero data (vitest under node 22 per the PWA toolchain note).

## Scope / sequencing / out of scope
- **Sequence:** Phase 1 (join spine → capture gaps → views → brain endpoints → Node proxy) then Phase 2 (UI). Phase 1 is the irreplaceable moat; Phase 2 makes it visible.
- **Out of scope (now):** the `recId`-in-response variant (session_id join is sufficient + non-disturbing); external warehouse/PostHog (Approach C) — revisit at scale; identity resolution across devices (anon `device_id` is the unit); merchant-facing self-serve view of "we sent you N" (superadmin-only for v1).

## Risks
- **Missing/un-applied Supabase migrations** → `_safe(view, default)` degrades gracefully; document an "apply migrations" deploy step.
- **`query_struct` shape drift** → views read defensively (JSONB path with COALESCE), tolerate missing keys.
- **Heavy views at scale** → start as plain views; promote hot ones to materialized + scheduled refresh if slow (deferred until traffic shows the need).
