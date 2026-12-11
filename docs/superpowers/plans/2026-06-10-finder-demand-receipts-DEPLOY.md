# Demand Receipts — Deploy Notes

Branch: `feat/finder-ranking-v2` · Commits `9926af7c`…`de680c90` (Phases 0–4).

Goal: make the demand-receipt headline numbers defensible — *"Last week your
restaurant appeared in N searches, won X group polls, and Y people tapped
directions. Claim your free profile →"* — and surface them to owners + an
internal funnel.

## 1. Supabase migrations (apply in order, idempotent)
Run against the Finder Supabase Postgres (already applied to the study/shared DB
during build; re-run on prod):
- `00025_finder_events_v2.sql` — adds `id / viewer_id / poll_id / result_position`
  to `finder_events` + dedup index. Append-only; new cols nullable.
- `00026_finder_weekly_stats.sql` — `restaurant_weekly_stats` + `finder_fn_weekly_rollup(date)`.
- `00027_finder_receipts.sql` — `finder_receipts`.
- `00028_finder_demand_rpcs.sql` — `finder_fn_receipt_funnel(date)` + `finder_fn_area_weekly_trend(int)`.

> Apply via `DATABASE_URL` (psql / a psycopg one-shot) — the service-role REST
> key on the study env lacks INSERT grants on `finder_events` (RLS); prod's
> real service key has them. DDL via `DATABASE_URL` has full access.

## 2. Brain (sling-agentic-module) — restart required
- New routes (`src/routes/finder.py`): `POST /finder/admin/weekly-rollup`,
  `GET /finder/admin/receipts`, `GET /finder/claim/{id}` (public attribution hop),
  `POST /finder/claim/{id}/start`, `POST /finder/claim/{id}/complete`,
  `GET /finder/admin/receipt-funnel`, `GET /finder/admin/area-trend`.
- New APScheduler job (`src/services/par_cron.py`): **Monday 06:00 IST** →
  `run_weekly_rollup()` then `generate_demand_receipts()` for the previous
  complete Mon–Sun IST week. Gated by the same `ENABLE_CRON` flag as the other
  finder jobs — confirm it's set on the box that should run cron.
- Admin endpoints reuse the existing `_require_admin` (`X-Finder-Admin-Token`);
  ensure `FINDER_ADMIN_TOKEN` is set on the brain.
- Env (optional, sane defaults): `RECEIPT_MIN_IMPRESSIONS=20`,
  `RECEIPT_MIN_DIRECTIONS=5`, `RECEIPT_CLAIM_BASE=https://restrofinder.com/claim`,
  `RECEIPT_APP_BASE=https://app.restrofinder.com` (claim-link redirect target).
- Restart the brain so routes + cron load.

## 3. Node gateway (server)
- New superadmin proxies (`finderInsights.controller.js` + `superadmin.routes.js`):
  `GET .../finder/receipt-funnel`, `GET .../finder/area-trend`, under
  `requirePermission('finder_analytics')` (same as the existing funnel).
  Custom handlers (not `makeHandler`, which only forwards `?days=`) so
  `week_start` / `weeks` pass through. Standard server redeploy.

## 4. Frontends — rebuild
- **finder-pwa**: `search_impression` now fires client-side per rendered result
  (pick=0 / backups=1..N) on `/find` + `/chat`; a 30-day `viewerId`; new public
  `/claim/:receiptId` owner route (bypasses the diner consent gate). Rebuild.
- **client (superadmin)**: new **Receipts** tab on Finder Insights. Rebuild.

## 5. First-run verification (prod)
- Hit `POST /finder/admin/weekly-rollup` (admin token) for last week, then
  `GET /finder/admin/receipts?format=json` → receipts with real numbers.
- Open the superadmin **Receipts** tab → funnel + area-trend render.
  **Watch the area-trend on first real view**: the brain RPC unwrap assumes
  supabase-py returns the `json` RPC result directly (verified shape via
  `DATABASE_URL`); if the area table groups under a synthetic key instead of
  real area names, the supabase-py REST client wrapped the result — adjust the
  unwrap in `admin_area_trend` (couldn't be tested locally — study REST key
  is RLS-limited).
- Click a `claim_url` → 302 to the PWA claim page, receipt status flips
  `pending`→`clicked`.

## Known v1 limitations (by design, documented in code)
- `search_impression` counts "returned in the response list", not viewport-visible.
  It only starts accruing once this PWA build is live — historical weeks read 0
  searches (the receipt template omits any zero clause, so it never says
  "0 searches"; receipts still qualify on poll wins / direction taps).
- `poll_vote` / server-emitted poll rows carry `viewer_id = null` (no per-voter
  dedup) — fine, polls are low-volume and counted raw.
- Area-trend = raw event counts (not per-viewer deduped); directional only, not
  the owner-facing rollup numbers.
