-- Restaurant Finder v0 — finder_recommendation_log table
-- Date: 2026-05-24
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §5

CREATE TABLE IF NOT EXISTS finder_recommendation_log (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID REFERENCES finder_users(id) ON DELETE SET NULL,
    query_struct JSONB NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    raw_query TEXT NOT NULL,
    candidate_ids TEXT[] NOT NULL DEFAULT '{}',
    chosen_id TEXT,
    backup_ids TEXT[] NOT NULL DEFAULT '{}',
    scores JSONB NOT NULL DEFAULT '{}'::jsonb,
    confidence TEXT CHECK (confidence IN ('verified','community-light','public-only','low-match')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reclog_user ON finder_recommendation_log(user_id);
CREATE INDEX IF NOT EXISTS idx_reclog_created ON finder_recommendation_log(created_at DESC);

ALTER TABLE finder_feedback_events
    ADD CONSTRAINT fk_feedback_rec FOREIGN KEY (source_rec_id)
    REFERENCES finder_recommendation_log(id) ON DELETE SET NULL;
