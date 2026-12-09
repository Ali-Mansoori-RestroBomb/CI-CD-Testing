-- RestoBrain / Sling: collect inputs + outputs for future fine-tuning (no PII in application inserts)

CREATE TABLE IF NOT EXISTS training_data (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL,
    feature TEXT NOT NULL,
    "input" JSONB NOT NULL DEFAULT '{}'::jsonb,
    sling_output JSONB NOT NULL DEFAULT '{}'::jsonb,
    model_used TEXT NOT NULL DEFAULT '',
    restaurant_segment TEXT,
    city TEXT,
    quality_score DOUBLE PRECISION,
    is_training_approved BOOLEAN,
    outcome TEXT,
    outcome_measured_at TIMESTAMPTZ,
    owner_action JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_td_feature ON training_data (feature, quality_score DESC);
CREATE INDEX IF NOT EXISTS idx_td_restaurant ON training_data (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_td_approved ON training_data (is_training_approved, feature);
CREATE INDEX IF NOT EXISTS idx_td_outcome ON training_data (feature, outcome_measured_at)
    WHERE outcome IS NULL;

ALTER TABLE training_data ENABLE ROW LEVEL SECURITY;
