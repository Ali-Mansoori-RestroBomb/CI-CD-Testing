-- Restaurant Finder v0 — finder_users table
-- Date: 2026-05-24
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §5

CREATE TABLE IF NOT EXISTS finder_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id TEXT UNIQUE NOT NULL,
    oauth_provider TEXT CHECK (oauth_provider IN ('google', 'apple') OR oauth_provider IS NULL),
    oauth_sub TEXT,
    language_pref TEXT NOT NULL DEFAULT 'en',
    taste_vector JSONB,
    score INT NOT NULL DEFAULT 0,
    age_band TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(oauth_provider, oauth_sub)
);

CREATE INDEX IF NOT EXISTS idx_finder_users_device ON finder_users(device_id);
CREATE INDEX IF NOT EXISTS idx_finder_users_oauth ON finder_users(oauth_provider, oauth_sub) WHERE oauth_sub IS NOT NULL;
