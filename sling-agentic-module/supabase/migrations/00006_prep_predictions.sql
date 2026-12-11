-- Prep quantity predictions (per restaurant, per calendar day)
CREATE TABLE IF NOT EXISTS prep_predictions (
    restaurant_id TEXT NOT NULL,
    pred_date DATE NOT NULL,
    content JSONB NOT NULL,
    generated_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (restaurant_id, pred_date)
);

CREATE INDEX IF NOT EXISTS idx_prep_predictions_generated ON prep_predictions (generated_at DESC);

ALTER TABLE prep_predictions ENABLE ROW LEVEL SECURITY;
