import AttendanceMark from '../models/AttendanceMark.js';
import { deletePublicObject } from './storage.service.js';

/** DPDP Act 2023. A selfie is personal data; ninety days is what staff consent
 *  to at enrolment, and what the consent notice says. Changing this number
 *  means rewording the notice and bumping CONSENT_VERSION. */
export const RETENTION_DAYS = 90;

/** One query's worth of rows. The run LOOPS over batches (below) — it used to
 *  do exactly one, which quietly capped the whole platform's deletion rate at
 *  500 selfies a night. At ~40 marks per store per day, daily arrivals exceed
 *  that at roughly 13 active stores, after which the backlog grows without
 *  bound and selfies sit past 90 days for ever while the log cheerfully reads
 *  `scanned=500 purged=500`. The 90-day promise is in the consent notice; it
 *  cannot be allowed to fail silently. */
export const BATCH = 500;

/** Ceiling on batches per run, so a runaway cannot spin all night: 50 * 500 =
 *  25,000 rows, comfortably more than any plausible night's arrivals plus a
 *  backlog, and bounded. Hitting it is LOGGED loudly — that is the signal
 *  that the nightly job is no longer keeping up, which is the condition the
 *  single-batch version could never report. */
export const MAX_BATCHES = 50;

/**
 * Delete selfies past the retention window, keeping their marks.
 *
 * The row survives entirely — times, coordinates, distance, verdict — so
 * payroll history and the audit trail outlive the photograph. Only the two
 * fields naming the stored object go null.
 *
 * Without this a 20-person store accumulates roughly 600 images a month, kept
 * for ever. It ships WITH the feature: a deletion job deferred is a deletion
 * job that never runs.
 */
export async function purgeExpiredSelfies({
  now = new Date(), retentionDays = RETENTION_DAYS, deleteObject = deletePublicObject,
  // Test seams, like `deleteObject` above. Production passes neither; the
  // ceiling and the no-progress break are otherwise only reachable by seeding
  // 25,000 rows, which no test should have to do to prove a bound exists.
  batch = BATCH, maxBatches = MAX_BATCHES,
} = {}) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);

  let scanned = 0;
  let purged = 0;
  let failed = 0;
  let batches = 0;
  let ceilingHit = false;

  // Loop until a SHORT batch comes back — that is the only proof the backlog
  // is drained. See BATCH above for what one batch per run cost.
  for (;;) {
    // `{ selfieKey: { $type: 'string' } }` — not `{ $ne: null }` — because that
    // is the exact partialFilterExpression on the (selfieKey, at) index
    // (AttendanceMark.js). Mongo's planner only recognises a query predicate as
    // satisfying a partial index for a narrow set of operators ($eq, $exists,
    // $gt/$gte/$lt/$lte, $type, $in); $ne is not among them, so a `$ne: null`
    // filter here would silently fall back to a full collection scan.
    //
    // No skip/cursor: a purged row no longer matches the filter, so the next
    // query naturally returns the NEXT 500. That is also why a batch which
    // purges nothing must break — see below.
    const stale = await AttendanceMark.find({ selfieKey: { $type: 'string' }, at: { $lt: cutoff } })
      .select('_id selfieKey')
      .limit(batch)
      .lean();

    if (stale.length === 0) break;

    batches += 1;
    scanned += stale.length;
    let batchPurged = 0;

    for (const row of stale) {
      try {
        await deleteObject(row.selfieKey);
        await AttendanceMark.updateOne({ _id: row._id }, { $set: { selfieKey: null, selfieUrl: null } });
      } catch {
        // Leave the keys in place on ANY failure in this row — the storage
        // delete or the write that nulls the keys. Nulling them while the
        // object survives (or before we know the write landed) would orphan it
        // in the bucket for ever, with nothing left pointing at it — the
        // opposite of what this job is for. The next run retries; deleting an
        // already-deleted object is a safe no-op on S3-compatible storage, so a
        // retry after a write failure costs nothing.
        failed += 1;
        continue;
      }
      batchPurged += 1;
    }
    purged += batchPurged;

    // A full batch that purged NOTHING would be re-selected verbatim by the
    // next query (failed rows keep their keys), so looping on would spin on
    // the same 500 rows until the ceiling. Storage is down or the write path
    // is broken; either way the next run retries.
    if (batchPurged === 0) break;

    // A short batch means there was nothing more to select — done.
    if (stale.length < batch) break;

    if (batches >= maxBatches) {
      ceilingHit = true;
      break;
    }
  }

  if (ceilingHit) {
    // Loud on purpose. This is the condition under which selfies are still
    // sitting past ninety days when the job ends, and the only way anyone
    // finds out before a subject access request does.
    console.error(
      `[selfiePurge] hit the per-run ceiling of ${maxBatches} batches (${purged} purged, ${failed} failed). ` +
      'A backlog of expired selfies REMAINS past the 90-day promise — raise BATCH/MAX_BATCHES or run the job more often.',
    );
  }

  return { scanned, purged, failed, batches, ceilingHit };
}
