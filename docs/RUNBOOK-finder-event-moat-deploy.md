# Deploy Runbook — Finder Event Moat (Phase 1 data layer)

Required at deploy time. The Phase 1 code is merged on `feat/restaurant-finder-v0`.

## 1. Supabase migrations (additive + idempotent — safe to re-run)
Apply to the **production Supabase** with the code deploy:
- `sling-agentic-module/supabase/migrations/00022_finder_reclog_join_keys.sql`
  — adds `device_id` / `session_id` columns + indexes to `finder_recommendation_log` (the intent↔behaviour join key).
- `sling-agentic-module/supabase/migrations/00023_finder_insight_functions.sql`
  — `finder_fn_{overview,demand_gap,restaurant_demand,search_intel,concierge_group}(days int)` aggregation functions.

> Applied to the current env's Supabase on **2026-06-05** and verified (all 5 functions callable, return correct shapes). Re-running is harmless.

## 2. Env var — `FINDER_ADMIN_TOKEN` (a shared secret) — **NOT YET SET**
Set the **same** value in both:
- `sling-agentic-module/.env` — the brain gates `/finder/admin/*` on this (`_require_admin`, timing-safe compare).
- `server/.env` — the Node proxy forwards it as the `x-finder-admin-token` header.

Generate: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`

Behaviour if unset: the brain returns 403 → the Node proxy returns **502** on `/api/v1/superadmin/finder/*`. (The dashboard handles this with an error/empty state.)

## 3. Superadmin permission
`finder_analytics` is now in `VALID_PERMISSIONS` (`adminManagement.controller.js`). **Root** admins see the Finder Insights data by default; grant `finder_analytics` to support/sales admins via Admin Management as needed.

## Post-deploy verification
```bash
# Brain direct (token required):
curl -s -H "x-finder-admin-token: $FINDER_ADMIN_TOKEN" "$BRAIN_URL/finder/admin/overview?days=30"   # → JSON {dau,wau,mau,...}
# Through Node (superadmin session cookie):
#   GET /api/v1/superadmin/finder/overview  → same JSON ; 403 without superadmin auth
```
Pre-traffic, metrics are mostly zeros — expected. The endpoints degrade safely (empty/{error}) if a function/view is missing.

## Endpoint → response shapes (for the Phase 2 dashboard)
- `overview` → `{dau,wau,mau,total_users,returning_users,sessions,avg_session_seconds,avg_searches_per_session,funnel{search,viewed,im_going,went},days}`
- `demand-gap` / `restaurant-demand` → `{rows:[...]}`
- `search-intel` → `{total,no_match_rate,by_confidence,by_language,top_queries}`
- `concierge-group` → `{concierge{opened,message,pick,reject},group{start,created,joined,voted,decided,solved}}`
