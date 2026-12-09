-- Restaurant Finder v0 — RPC for per-user feedback counts by type
-- Date: 2026-05-26
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §6 (/finder/score)

CREATE OR REPLACE FUNCTION finder_count_feedback_by_type(u_id uuid)
RETURNS TABLE (type text, count bigint)
LANGUAGE sql STABLE AS $$
  SELECT type, count(*) FROM finder_feedback_events
  WHERE user_id = u_id GROUP BY type;
$$;
