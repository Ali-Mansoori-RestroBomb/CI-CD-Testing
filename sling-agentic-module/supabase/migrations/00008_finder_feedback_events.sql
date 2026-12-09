-- Restaurant Finder v0 — finder_feedback_events table
-- Date: 2026-05-24
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §5

CREATE TABLE IF NOT EXISTS finder_feedback_events (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES finder_users(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL,
    occasion TEXT CHECK (occasion IN ('date','friends','family','solo','drinks','celebration')),
    type TEXT NOT NULL CHECK (type IN ('tag','share','return')),
    vibe_tag TEXT,
    was_recommended BOOLEAN NOT NULL DEFAULT false,
    source_rec_id BIGINT,
    weight NUMERIC NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_user ON finder_feedback_events(user_id);
CREATE INDEX IF NOT EXISTS idx_feedback_restaurant_occasion ON finder_feedback_events(restaurant_id, occasion);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON finder_feedback_events(created_at DESC);
