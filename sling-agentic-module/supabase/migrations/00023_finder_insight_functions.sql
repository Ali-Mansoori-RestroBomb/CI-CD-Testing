-- Restaurant Finder — Phase 1 moat: aggregation functions for the insights
-- dashboard. Parameterized by a lookback window (days). All tolerate zero rows.

-- OVERVIEW: active users, returning rate, traffic, funnel.
CREATE OR REPLACE FUNCTION finder_fn_overview(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH win AS (SELECT now() - (days || ' days')::interval AS since),
  ev AS (SELECT * FROM finder_events, win WHERE created_at >= since),
  day_dev AS (SELECT DISTINCT device_id, date_trunc('day', created_at) d FROM ev),
  sess AS (
    SELECT session_id, max(created_at) - min(created_at) AS len,
           count(*) FILTER (WHERE event_type='search_submitted') AS searches
    FROM ev WHERE session_id IS NOT NULL GROUP BY session_id
  )
  SELECT json_build_object(
    'dau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '1 day'),
    'wau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '7 days'),
    'mau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '30 days'),
    'total_users', (SELECT count(DISTINCT device_id) FROM ev),
    'returning_users', (SELECT count(*) FROM (SELECT device_id FROM day_dev GROUP BY device_id HAVING count(*)>=2) r),
    'sessions', (SELECT count(*) FROM sess),
    'avg_session_seconds', COALESCE((SELECT EXTRACT(epoch FROM avg(len)) FROM sess), 0),
    'avg_searches_per_session', COALESCE((SELECT avg(searches) FROM sess), 0),
    'funnel', json_build_object(
      'search',     (SELECT count(*) FROM ev WHERE event_type='search_submitted'),
      'viewed',     (SELECT count(*) FROM ev WHERE event_type='restaurant_viewed'),
      'im_going',   (SELECT count(*) FROM ev WHERE event_type='im_going'),
      'went',       (SELECT count(*) FROM ev WHERE event_type='i_went_here')
    ),
    'days', days
  );
$$;

-- DEMAND GAP: unmet demand by parsed dimension × confidence.
CREATE OR REPLACE FUNCTION finder_fn_demand_gap(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT (query_struct->>'area') AS area,
           jsonb_array_elements_text(COALESCE(query_struct->'cuisine_tokens','[]'::jsonb)) AS cuisine,
           confidence,
           (query_struct ? 'no_match') AS no_match
    FROM finder_recommendation_log
    WHERE created_at >= now() - (days || ' days')::interval
  )
  SELECT COALESCE(json_agg(row), '[]'::json) FROM (
    SELECT area, cuisine, count(*) AS searches,
           count(*) FILTER (WHERE confidence IN ('low-match') OR no_match) AS unmet
    FROM r WHERE cuisine IS NOT NULL
    GROUP BY area, cuisine
    HAVING count(*) >= 1
    ORDER BY unmet DESC, searches DESC
    LIMIT 200
  ) row;
$$;

-- RESTAURANT DEMAND: per-restaurant funnel ("we sent you N").
CREATE OR REPLACE FUNCTION finder_fn_restaurant_demand(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH ev AS (
    SELECT restaurant_id, event_type FROM finder_events
    WHERE created_at >= now() - (days || ' days')::interval AND restaurant_id IS NOT NULL
  )
  SELECT COALESCE(json_agg(row), '[]'::json) FROM (
    SELECT restaurant_id,
           count(*) FILTER (WHERE event_type='restaurant_viewed') AS viewed,
           count(*) FILTER (WHERE event_type='im_going')          AS im_going,
           count(*) FILTER (WHERE event_type='i_went_here')       AS went
    FROM ev GROUP BY restaurant_id
    ORDER BY went DESC, im_going DESC, viewed DESC
    LIMIT 500
  ) row;
$$;

-- SEARCH INTELLIGENCE: top queries, confidence mix, language split.
CREATE OR REPLACE FUNCTION finder_fn_search_intel(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT raw_query, confidence, language, (query_struct ? 'no_match') AS no_match
    FROM finder_recommendation_log
    WHERE created_at >= now() - (days || ' days')::interval
  )
  SELECT json_build_object(
    'total', (SELECT count(*) FROM r),
    'no_match_rate', COALESCE((SELECT count(*) FILTER (WHERE no_match)::float / NULLIF(count(*),0) FROM r), 0),
    'by_confidence', (SELECT COALESCE(json_object_agg(confidence, c), '{}'::json) FROM (SELECT confidence, count(*) c FROM r GROUP BY confidence) x),
    'by_language',   (SELECT COALESCE(json_object_agg(language, c), '{}'::json)  FROM (SELECT language, count(*) c FROM r GROUP BY language) y),
    'top_queries',   (SELECT COALESCE(json_agg(row), '[]'::json) FROM (SELECT lower(raw_query) q, count(*) n FROM r GROUP BY lower(raw_query) ORDER BY n DESC LIMIT 50) row)
  );
$$;

-- CONCIERGE & GROUP: feature funnels.
CREATE OR REPLACE FUNCTION finder_fn_concierge_group(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH ev AS (SELECT event_type FROM finder_events WHERE created_at >= now() - (days || ' days')::interval)
  SELECT json_build_object(
    'concierge', json_build_object(
      'opened', (SELECT count(*) FROM ev WHERE event_type='concierge_opened'),
      'message',(SELECT count(*) FROM ev WHERE event_type='concierge_message'),
      'pick',   (SELECT count(*) FROM ev WHERE event_type='concierge_pick'),
      'reject', (SELECT count(*) FROM ev WHERE event_type='concierge_reject')
    ),
    'group', json_build_object(
      'start',  (SELECT count(*) FROM ev WHERE event_type='group_start'),
      'created',(SELECT count(*) FROM ev WHERE event_type='group_created'),
      'joined', (SELECT count(*) FROM ev WHERE event_type='group_joined'),
      'voted',  (SELECT count(*) FROM ev WHERE event_type='group_voted'),
      'decided',(SELECT count(*) FROM ev WHERE event_type='group_decided'),
      'solved', (SELECT count(*) FROM ev WHERE event_type='group_solved')
    )
  );
$$;
