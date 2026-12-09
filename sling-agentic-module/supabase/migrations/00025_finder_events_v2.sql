-- 00025_finder_events_v2.sql — additive columns for demand-receipt tracking.
-- finder_events stays APPEND-ONLY; never mutate rows. New columns are nullable.
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS viewer_id text;
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS poll_id text;
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS result_position int;
-- Note: an expression index column must be wrapped in its own parentheses, so
-- the (timestamptz AT TIME ZONE 'const')::date cast needs the extra ( ).
CREATE INDEX IF NOT EXISTS idx_fevents_dedup
  ON finder_events (restaurant_id, viewer_id, event_type, ((created_at AT TIME ZONE 'Asia/Kolkata')::date));
CREATE INDEX IF NOT EXISTS idx_fevents_poll ON finder_events (poll_id) WHERE poll_id IS NOT NULL;
