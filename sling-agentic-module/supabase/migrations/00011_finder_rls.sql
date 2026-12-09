-- Restaurant Finder v0 — Row Level Security policies
-- Date: 2026-05-24
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §5

ALTER TABLE finder_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE finder_feedback_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE finder_recommendation_log ENABLE ROW LEVEL SECURITY;
-- finder_restaurant_stats is public read; no RLS.

CREATE POLICY finder_users_self_read ON finder_users
    FOR SELECT USING (
        device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
        OR (oauth_sub = auth.jwt()->>'sub' AND oauth_provider = auth.jwt()->>'provider')
    );

CREATE POLICY finder_users_self_write ON finder_users
    FOR ALL USING (
        device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
        OR (oauth_sub = auth.jwt()->>'sub' AND oauth_provider = auth.jwt()->>'provider')
    );

CREATE POLICY feedback_self_read ON finder_feedback_events
    FOR SELECT USING (
        user_id IN (SELECT id FROM finder_users WHERE
            device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
            OR (oauth_sub = auth.jwt()->>'sub' AND oauth_provider = auth.jwt()->>'provider'))
    );

CREATE POLICY feedback_self_write ON finder_feedback_events
    FOR INSERT WITH CHECK (
        user_id IN (SELECT id FROM finder_users WHERE
            device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
            OR (oauth_sub = auth.jwt()->>'sub' AND oauth_provider = auth.jwt()->>'provider'))
    );

CREATE POLICY reclog_self_read ON finder_recommendation_log
    FOR SELECT USING (
        user_id IN (SELECT id FROM finder_users WHERE
            device_id = current_setting('request.headers', true)::json->>'x-finder-device-id'
            OR (oauth_sub = auth.jwt()->>'sub' AND oauth_provider = auth.jwt()->>'provider'))
    );

-- Note: service role bypasses RLS for backend writes via supabase-py service key.
