-- 0007_training_aggregates.sql
--
-- Cross-restaurant anonymised training aggregates. Written ONLY by the boundary
-- function (`sling-agentic-module/src/services/boundary.py`) after k-anonymity
-- filtering. Read by brain training/orchestrator code via the Supabase service role.
--
-- The Spec A boundary contract (ToS §8.3) is auditable; this table is its sink.
-- See `docs/superpowers/specs/2026-05-28-restrobomb-connect-ingest-foundation-design.md` §6.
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

-- RLS: defence-in-depth. The boundary code uses the service role (which bypasses RLS),
-- but any other path (anon/authenticated via Supabase REST/PostgREST/RPC) must default-deny.
-- We intentionally add NO policies — that means: no role except service_role can read or write.
ALTER TABLE training_aggregates ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE training_aggregates IS
  'Anonymised cross-restaurant aggregates (Connect Spec A boundary sink). '
  'RLS enabled with no policies — only service_role may read/write. '
  'Written only by boundary.anonymise_for_training in sling.';
