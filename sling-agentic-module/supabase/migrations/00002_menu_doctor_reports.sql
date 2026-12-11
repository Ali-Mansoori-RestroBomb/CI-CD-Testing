-- Menu Doctor cached reports (per restaurant, 24h TTL enforced in app)
CREATE TABLE IF NOT EXISTS menu_doctor_reports (
    restaurant_id TEXT PRIMARY KEY,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    content JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_menu_doctor_generated ON menu_doctor_reports (generated_at DESC);

ALTER TABLE menu_doctor_reports ENABLE ROW LEVEL SECURITY;
