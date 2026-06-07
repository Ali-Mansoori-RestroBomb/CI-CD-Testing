-- Restaurant Finder v0 — allow no-match recommendations to be logged
-- Date: 2026-05-30
-- Audit finding H1: no-match recommendations insert confidence='no_match' and
-- a no_match flag, but the original CHECK constraint did not permit 'no_match'
-- and there was no no_match column — so every no-match insert raised, was
-- swallowed, and returned recId=0. Result: 100% of no-match events were
-- silently dropped, skewing KPI feedback/share-rate denominators and leaving
-- no analytics on how often the matcher fails (the key tuning signal).

ALTER TABLE finder_recommendation_log
    ADD COLUMN IF NOT EXISTS no_match BOOLEAN NOT NULL DEFAULT false;

-- Widen the confidence CHECK to include 'no_match'. The original constraint
-- was created inline (auto-named *_confidence_check); drop if present, then
-- re-add a named, widened constraint so this migration is idempotent.
ALTER TABLE finder_recommendation_log
    DROP CONSTRAINT IF EXISTS finder_recommendation_log_confidence_check;
ALTER TABLE finder_recommendation_log
    ADD CONSTRAINT finder_recommendation_log_confidence_check
    CHECK (confidence IN ('verified','community-light','public-only','low-match','no_match'));

CREATE INDEX IF NOT EXISTS idx_reclog_no_match ON finder_recommendation_log(no_match);
