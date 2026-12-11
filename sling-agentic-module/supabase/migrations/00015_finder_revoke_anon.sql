-- Restaurant Finder v0 — lock down PII tables to service-role only
-- Date: 2026-05-30
-- Audit finding M9: all finder Supabase access uses the service_role key
-- (bypasses RLS), and the header-trust RLS policies in 00011 are inert +
-- trivially spoofable (they read request.headers->>'x-finder-device-id', an
-- unauthenticated client value). No migration revoked default grants, so the
-- policies give a FALSE sense of protection — if PostgREST/anon is ever
-- pointed at these tables, finder_users (device_id), finder_feedback_events,
-- and finder_recommendation_log (raw_query, query_struct — PII-ish) would be
-- exposed. The PWA does NOT read these tables directly (verified), so revoke
-- anon/authenticated access explicitly until a verified-JWT client path exists.

REVOKE ALL ON finder_users FROM anon, authenticated;
REVOKE ALL ON finder_feedback_events FROM anon, authenticated;
REVOKE ALL ON finder_recommendation_log FROM anon, authenticated;

-- finder_restaurant_stats is intentionally public read-only aggregate data —
-- left untouched so a future client-side trending/badge read can use the
-- anon key without exposing PII.
