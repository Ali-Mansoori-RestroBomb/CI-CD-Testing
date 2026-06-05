-- RestroFinder city waitlist (landing). Anon inserts only via RLS; no reads.
CREATE TABLE IF NOT EXISTS restrofinder_waitlist (
  id         BIGSERIAL PRIMARY KEY,
  email      TEXT        NOT NULL,
  city       TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE restrofinder_waitlist ENABLE ROW LEVEL SECURITY;

CREATE POLICY rf_waitlist_insert ON restrofinder_waitlist
  FOR INSERT TO anon
  WITH CHECK (true);

REVOKE SELECT ON restrofinder_waitlist FROM anon;
