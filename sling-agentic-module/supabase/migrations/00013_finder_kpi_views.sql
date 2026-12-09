-- Restaurant Finder v0 — KPI views per PRD §14
-- Date: 2026-05-27
-- 5 metrics: feedback_rate_90d, share_rate_90d, tag_polarity_ratio,
-- confirmed_returns_90d, restaurant_demand_pull (placeholder).

CREATE OR REPLACE VIEW finder_kpi_feedback_rate_90d AS
WITH rec AS (
  SELECT count(*)::numeric n FROM finder_recommendation_log
  WHERE created_at > now() - interval '90 days'
), tags AS (
  SELECT count(*)::numeric n FROM finder_feedback_events
  WHERE type = 'tag' AND was_recommended = true
    AND created_at > now() - interval '90 days'
)
SELECT
  CASE WHEN rec.n > 0 THEN tags.n / rec.n ELSE 0 END AS feedback_rate_90d,
  tags.n::int AS tagged_visits,
  rec.n::int AS recommended_visits
FROM rec, tags;

CREATE OR REPLACE VIEW finder_kpi_share_rate_90d AS
WITH rec AS (
  SELECT count(*)::numeric n FROM finder_recommendation_log
  WHERE created_at > now() - interval '90 days'
), shares AS (
  SELECT count(*)::numeric n FROM finder_feedback_events
  WHERE type = 'share' AND created_at > now() - interval '90 days'
)
SELECT
  CASE WHEN rec.n > 0 THEN shares.n / rec.n ELSE 0 END AS share_rate_90d,
  shares.n::int AS shared_picks,
  rec.n::int AS total_picks
FROM rec, shares;

CREATE OR REPLACE VIEW finder_kpi_tag_polarity AS
SELECT
  count(*) FILTER (WHERE vibe_tag = 'overrated_skip')::int AS negative,
  count(*) FILTER (WHERE vibe_tag IS NOT NULL AND vibe_tag <> 'overrated_skip')::int AS positive_or_neutral,
  count(*)::int AS total
FROM finder_feedback_events
WHERE type = 'tag' AND created_at > now() - interval '90 days';

CREATE OR REPLACE VIEW finder_kpi_returns_90d AS
SELECT count(*)::int AS confirmed_returns_90d
FROM finder_feedback_events
WHERE type = 'return' AND created_at > now() - interval '90 days';
