-- 00026_finder_weekly_stats.sql
-- Adds restaurant_weekly_stats table and idempotent rollup function.
--
-- Event-type verification (STEP 0, 2026-06-10):
--   direction taps  → 'action_directions' (RestaurantRoute.jsx:94, cardActions.js:10)
--   i'm going       → 'im_going' (FinderRoute.jsx:119, ConciergeCard.jsx:138)
--   detail view     → 'restaurant_viewed' (RestaurantRoute.jsx:63)
--                     NOTE: 'detail_view' is in KNOWN_EVENT_TYPES but NOT fired anywhere
--                     in the PWA yet; both strings are included defensively so future
--                     instrumentation doesn't silently zero-out the column.
--   search          → 'search_impression' (track.js:73)
--   polls           → 'poll_option_impression', 'poll_vote', 'poll_won' (poll_events.py)

CREATE TABLE IF NOT EXISTS restaurant_weekly_stats (
  restaurant_id            text NOT NULL,
  week_start               date NOT NULL,             -- Monday, IST
  search_impressions       int  NOT NULL DEFAULT 0,   -- deduped per viewer/day
  detail_views             int  NOT NULL DEFAULT 0,
  direction_taps           int  NOT NULL DEFAULT 0,   -- deduped per viewer/day
  im_going_taps            int  NOT NULL DEFAULT 0,   -- deduped per viewer/day
  poll_inclusions          int  NOT NULL DEFAULT 0,
  poll_votes_received      int  NOT NULL DEFAULT 0,
  poll_wins                int  NOT NULL DEFAULT 0,
  estimated_people_reached int  NOT NULL DEFAULT 0,   -- distinct viewers across all signals
  computed_at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, week_start)
);
CREATE INDEX IF NOT EXISTS idx_rws_week ON restaurant_weekly_stats (week_start);

CREATE OR REPLACE FUNCTION finder_fn_weekly_rollup(p_week_start date)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  ws timestamptz := (p_week_start::text || ' 00:00:00 Asia/Kolkata')::timestamptz;
  we timestamptz := ws + interval '7 days';
BEGIN
  WITH ev AS (
    SELECT restaurant_id, viewer_id, event_type, poll_id,
           (created_at AT TIME ZONE 'Asia/Kolkata')::date AS ist_day
    FROM finder_events
    WHERE created_at >= ws AND created_at < we AND restaurant_id IS NOT NULL
  ),
  -- Daily-dedup CTE: one row per (restaurant, viewer, event_type, day).
  -- Applies to impression/view/direction/going types only — poll events
  -- are NOT deduped here (each vote/win is a distinct act).
  dd AS (
    SELECT DISTINCT restaurant_id, viewer_id, event_type, ist_day
    FROM ev WHERE event_type IN (
      'search_impression',
      'restaurant_viewed', 'detail_view',
      'action_directions',
      'im_going'
    )
  ),
  agg AS (
    SELECT restaurant_id,
      count(*) FILTER (WHERE event_type = 'search_impression')                        AS impressions,
      count(*) FILTER (WHERE event_type IN ('restaurant_viewed', 'detail_view'))       AS views,
      count(*) FILTER (WHERE event_type IN ('action_directions'))                      AS directions,
      count(*) FILTER (WHERE event_type IN ('im_going'))                               AS goings
    FROM dd GROUP BY restaurant_id
  ),
  polls AS (
    SELECT restaurant_id,
      count(*) FILTER (WHERE event_type = 'poll_option_impression')        AS inclusions,
      count(*) FILTER (WHERE event_type = 'poll_vote')                     AS votes,
      count(*) FILTER (WHERE event_type = 'poll_won')                      AS wins
    FROM ev GROUP BY restaurant_id
  ),
  reach AS (
    SELECT restaurant_id, count(DISTINCT viewer_id) AS people FROM ev
    WHERE viewer_id IS NOT NULL GROUP BY restaurant_id
  ),
  merged AS (
    SELECT r.restaurant_id,
      COALESCE(a.impressions, 0) AS search_impressions,
      COALESCE(a.views,       0) AS detail_views,
      COALESCE(a.directions,  0) AS direction_taps,
      COALESCE(a.goings,      0) AS im_going_taps,
      COALESCE(p.inclusions,  0) AS poll_inclusions,
      COALESCE(p.votes,       0) AS poll_votes_received,
      COALESCE(p.wins,        0) AS poll_wins,
      COALESCE(re.people,     0) AS estimated_people_reached
    FROM (SELECT DISTINCT restaurant_id FROM ev) r
    LEFT JOIN agg   a  USING (restaurant_id)
    LEFT JOIN polls p  USING (restaurant_id)
    LEFT JOIN reach re USING (restaurant_id)
  )
  INSERT INTO restaurant_weekly_stats AS t
    (restaurant_id, week_start, search_impressions, detail_views, direction_taps,
     im_going_taps, poll_inclusions, poll_votes_received, poll_wins,
     estimated_people_reached, computed_at)
  SELECT restaurant_id, p_week_start, search_impressions, detail_views, direction_taps,
         im_going_taps, poll_inclusions, poll_votes_received, poll_wins,
         estimated_people_reached, now()
  FROM merged
  ON CONFLICT (restaurant_id, week_start) DO UPDATE SET
    search_impressions       = EXCLUDED.search_impressions,
    detail_views             = EXCLUDED.detail_views,
    direction_taps           = EXCLUDED.direction_taps,
    im_going_taps            = EXCLUDED.im_going_taps,
    poll_inclusions          = EXCLUDED.poll_inclusions,
    poll_votes_received      = EXCLUDED.poll_votes_received,
    poll_wins                = EXCLUDED.poll_wins,
    estimated_people_reached = EXCLUDED.estimated_people_reached,
    computed_at              = now();
END $$;
