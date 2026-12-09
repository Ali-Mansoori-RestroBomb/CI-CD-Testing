-- Restaurant Finder v0 — Phase D1: event stream
-- Date: 2026-05-30
-- Append-only behavioural events from the PWA (search/results/restaurant/
-- actions/engagement). Powers the superadmin insights dashboard (D4): demand
-- by restaurant/area/cuisine, funnel, feature usage, and the per-restaurant
-- "Finder sent you N visitors" merchant-proof. Service-role only.

CREATE TABLE IF NOT EXISTS finder_events (
    id            BIGSERIAL PRIMARY KEY,
    device_id     TEXT,
    session_id    TEXT,
    event_type    TEXT NOT NULL,
    restaurant_id TEXT,                       -- finderSlug when applicable
    area          TEXT,
    cuisines      TEXT[],
    query         TEXT,                        -- raw query (PII-ish; see retention)
    props         JSONB NOT NULL DEFAULT '{}'::jsonb,
    source        TEXT,                        -- screen / entry point
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fevents_type_created ON finder_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fevents_restaurant   ON finder_events(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_fevents_area         ON finder_events(area);
CREATE INDEX IF NOT EXISTS idx_fevents_created      ON finder_events(created_at);
CREATE INDEX IF NOT EXISTS idx_fevents_session      ON finder_events(session_id);

-- Service-role only: the backend writes via the service key; the anon PWA must
-- never read/write this table directly (mirrors migrations 00015/00016).
ALTER TABLE finder_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finder_events FROM anon, authenticated;

-- Retention: events carry the raw query (PII-ish), so auto-purge after 90 days.
-- Best-effort — skips cleanly if pg_cron isn't enabled (set it up manually then).
DO $$
BEGIN
    PERFORM cron.schedule(
        'finder_events_retention', '0 3 * * *',
        $j$ DELETE FROM finder_events WHERE created_at < now() - interval '90 days' $j$
    );
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron unavailable — set up a 90-day finder_events retention job manually';
END $$;
