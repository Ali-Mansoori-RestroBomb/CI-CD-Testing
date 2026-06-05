-- Restaurant Finder — Phase 1 moat: join keys on the recommendation log.
-- Lets recommendation_log (server-authoritative intent) join finder_events
-- (behaviour) on session_id, without any /recommend response or client change.
ALTER TABLE finder_recommendation_log ADD COLUMN IF NOT EXISTS device_id  TEXT;
ALTER TABLE finder_recommendation_log ADD COLUMN IF NOT EXISTS session_id TEXT;
CREATE INDEX IF NOT EXISTS idx_freclog_session ON finder_recommendation_log(session_id);
CREATE INDEX IF NOT EXISTS idx_freclog_device  ON finder_recommendation_log(device_id);
CREATE INDEX IF NOT EXISTS idx_freclog_created ON finder_recommendation_log(created_at);
