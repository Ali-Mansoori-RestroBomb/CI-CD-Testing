-- CONTRIB-1 (2026-06-02): feedback/vibe-tag now requires login (a verified
-- Supabase JWT). Record the authenticated Supabase user id on each feedback
-- event so ranking's first-party signal counts AUTHENTICATED contributors only
-- (forging the rank now requires forging OAuth identities, not rotating device-ids).
-- Nullable for backward compatibility with any pre-CONTRIB-1 rows.
alter table if exists finder_feedback_events
  add column if not exists auth_user_id uuid;

-- Helpful for distinct-authenticated-user ranking aggregations.
create index if not exists idx_finder_feedback_auth_user
  on finder_feedback_events (auth_user_id);
