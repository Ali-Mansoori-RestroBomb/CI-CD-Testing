-- Restaurant Finder v0 — DPDP retention (storage limitation)
-- Date: 2026-06-02
--
-- Hard-DELETE raw PII older than 90 days from all three finder PII tables.
--
-- Context: 00013_finder_kpi_views.sql contains WHERE created_at > now() - 90d
-- filters, but those are read-time VIEW filters only — they do NOT delete data.
-- This migration adds the actual purge.
--
-- NOTE: 00017_finder_events.sql already schedules a single-table cron job
-- ('finder_events_retention') for finder_events only.  This migration replaces
-- that narrow job with a consolidated three-table job ('finder_pii_purge_daily')
-- to cover finder_feedback_events and finder_recommendation_log as well.
--
-- Idempotency: the DO block unschedules both the old single-table job and the
-- consolidated job before re-creating the consolidated one, so re-applying this
-- migration (e.g. after a rollback/replay) is safe and leaves exactly one job.
--
-- Requires: pg_cron extension enabled in the Supabase project.
-- Fallback:  if pg_cron is NOT enabled, run scripts/purge_finder_pii.py from an
--            external daily scheduler (e.g. GitHub Actions, Render cron, etc.).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN

    -- Remove the narrow finder_events-only job from 00017 (if it exists).
    -- cron.unschedule raises an exception if the job doesn't exist, so guard it.
    BEGIN
      PERFORM cron.unschedule('finder_events_retention');
    EXCEPTION WHEN OTHERS THEN
      NULL; -- job didn't exist; safe to proceed
    END;

    -- Remove any previous version of the consolidated job (idempotent re-apply).
    BEGIN
      PERFORM cron.unschedule('finder_pii_purge_daily');
    EXCEPTION WHEN OTHERS THEN
      NULL; -- job didn't exist; safe to proceed
    END;

    -- Schedule consolidated three-table purge at 03:17 UTC daily.
    -- Offset from :00 to avoid thundering-herd with other Supabase cron jobs.
    PERFORM cron.schedule(
      'finder_pii_purge_daily',
      '17 3 * * *',
      $purge$
        DELETE FROM finder_events
          WHERE created_at < now() - INTERVAL '90 days';
        DELETE FROM finder_feedback_events
          WHERE created_at < now() - INTERVAL '90 days';
        DELETE FROM finder_recommendation_log
          WHERE created_at < now() - INTERVAL '90 days';
      $purge$
    );

    RAISE NOTICE 'finder_pii_purge_daily cron job scheduled (03:17 UTC daily, 90-day window)';

  ELSE
    RAISE NOTICE
      'pg_cron not enabled — run scripts/purge_finder_pii.py via an external '
      'daily scheduler (GitHub Actions / Render cron / etc.) to enforce DPDP '
      '90-day retention on finder_events, finder_feedback_events, '
      'finder_recommendation_log';
  END IF;
END $$;
