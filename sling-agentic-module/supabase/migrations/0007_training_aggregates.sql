-- 0007_training_aggregates.sql
CREATE TABLE IF NOT EXISTS training_aggregates (
  id              BIGSERIAL PRIMARY KEY,
  restaurant_id   UUID NOT NULL,
  hour_bucket     TIMESTAMPTZ NOT NULL,
  item_id         UUID,
  item_category   TEXT,
  qty_sum         INTEGER NOT NULL,
  revenue_sum     NUMERIC(12, 2) NOT NULL,
  day_of_week     SMALLINT NOT NULL,
  channel         TEXT NOT NULL,
  weather_bucket  TEXT,
  source_pos      TEXT NOT NULL,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_training_aggregates_restaurant_hour
  ON training_aggregates (restaurant_id, hour_bucket);
CREATE INDEX IF NOT EXISTS idx_training_aggregates_item_hour
  ON training_aggregates (item_id, hour_bucket);
