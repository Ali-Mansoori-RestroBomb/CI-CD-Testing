-- Restaurant Finder v0 — make finder_restaurant_stats read-only for anon
-- Date: 2026-05-30
-- Audit M9 follow-up: finder_restaurant_stats is intentionally PUBLIC (it holds
-- only aggregate ranking stats, so a future client-side trending/badge read can
-- use the anon key). But anon/authenticated had FULL write grants
-- (INSERT/UPDATE/DELETE) on it — anyone could mutate the ranking-stats table
-- via PostgREST. Tighten to SELECT only. Backend writes use the service_role
-- key, which is unaffected.

REVOKE ALL ON finder_restaurant_stats FROM anon, authenticated;
GRANT SELECT ON finder_restaurant_stats TO anon, authenticated;
