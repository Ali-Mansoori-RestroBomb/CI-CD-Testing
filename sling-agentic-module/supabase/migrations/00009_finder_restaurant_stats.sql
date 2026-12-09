-- Restaurant Finder v0 — finder_restaurant_stats aggregate table
-- Date: 2026-05-24
-- From: docs/superpowers/specs/2026-05-24-restaurant-finder-v0-design.md §5

CREATE TABLE IF NOT EXISTS finder_restaurant_stats (
    restaurant_id TEXT NOT NULL,
    occasion TEXT NOT NULL,
    first_party_quality NUMERIC NOT NULL DEFAULT 0,
    confidence_w NUMERIC NOT NULL DEFAULT 0,
    tag_distribution JSONB NOT NULL DEFAULT '{}'::jsonb,
    return_rate NUMERIC NOT NULL DEFAULT 0,
    share_rate NUMERIC NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (restaurant_id, occasion)
);

CREATE INDEX IF NOT EXISTS idx_stats_updated ON finder_restaurant_stats(updated_at DESC);
