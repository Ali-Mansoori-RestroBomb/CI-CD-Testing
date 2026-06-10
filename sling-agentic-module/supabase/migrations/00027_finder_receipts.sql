CREATE TABLE IF NOT EXISTS finder_receipts (
  receipt_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id text NOT NULL,
  week_start    date NOT NULL,
  message_text  text NOT NULL,
  claim_url     text NOT NULL,
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','sent','clicked','claim_started','claimed')),
  owner_phone   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, week_start)
);
CREATE INDEX IF NOT EXISTS idx_receipts_week_status ON finder_receipts (week_start, status);
