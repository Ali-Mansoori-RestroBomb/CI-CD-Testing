-- Receipt funnel for a week: sent -> clicked -> claim_started -> claimed.
CREATE OR REPLACE FUNCTION finder_fn_receipt_funnel(p_week_start date)
RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'week_start',    p_week_start,
    'total',         count(*),
    'sent',          count(*) FILTER (WHERE status IN ('sent','clicked','claim_started','claimed')),
    'clicked',       count(*) FILTER (WHERE status IN ('clicked','claim_started','claimed')),
    'claim_started', count(*) FILTER (WHERE status IN ('claim_started','claimed')),
    'claimed',       count(*) FILTER (WHERE status = 'claimed'))
  FROM finder_receipts WHERE week_start = p_week_start;
$$;

-- Per-area weekly trend, last N weeks, aggregated straight from finder_events
-- (catalog is NOT in PG; finder_events already carries server-derived `area`).
-- NOTE: these are RAW event counts (not per-viewer deduped) — directional trend
-- for the internal dashboard only, NOT the owner-facing rollup numbers.
CREATE OR REPLACE FUNCTION finder_fn_area_weekly_trend(p_weeks int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT (date_trunc('week', (created_at AT TIME ZONE 'Asia/Kolkata')))::date AS week_start,
           COALESCE(area, 'unknown') AS area,
           count(*) FILTER (WHERE event_type = 'search_impression')  AS imp,
           count(*) FILTER (WHERE event_type = 'poll_won')           AS wins,
           count(*) FILTER (WHERE event_type = 'action_directions')  AS dirs
    FROM finder_events
    WHERE created_at >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - (p_weeks*7))
      AND event_type IN ('search_impression','poll_won','action_directions')
    GROUP BY 1, 2
  )
  SELECT COALESCE(json_agg(w ORDER BY week_start, area), '[]'::json) FROM w;
$$;
