-- Churn prediction snapshots (order-frequency model). Privacy: phone_hash + optional last4 for UI.

CREATE TABLE IF NOT EXISTS customer_churn_scores (
    id BIGSERIAL PRIMARY KEY,
    restaurant_id TEXT NOT NULL,
    phone_hash TEXT NOT NULL,
    name TEXT,
    phone_last4 TEXT,
    segment customer_segment NOT NULL DEFAULT 'regular',
    order_count INT NOT NULL DEFAULT 0,
    avg_gap_days DOUBLE PRECISION,
    last_order_at TIMESTAMPTZ,
    days_since_last INT,
    churn_score DOUBLE PRECISION DEFAULT 0,
    fav_item_name TEXT,
    updated_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (restaurant_id, phone_hash)
);

CREATE INDEX IF NOT EXISTS idx_churn_restaurant_segment ON customer_churn_scores (restaurant_id, segment);
CREATE INDEX IF NOT EXISTS idx_churn_restaurant_updated ON customer_churn_scores (restaurant_id, updated_at DESC);

ALTER TABLE customer_churn_scores ENABLE ROW LEVEL SECURITY;
