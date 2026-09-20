import AttendanceMark from '../models/AttendanceMark.js';
import { deletePublicObject } from './storage.service.js';

/** DPDP Act 2023. A selfie is personal data; ninety days is what staff consent
 *  to at enrolment, and what the consent notice says. Changing this number
 *  means rewording the notice and bumping CONSENT_VERSION. */
export const RETENTION_DAYS = 90;

/** Bounded so one night's run cannot hold a connection for ever on a store
 *  that has been marking for a year. The job runs nightly; a backlog drains
 *  over a few nights. */
const BATCH = 500;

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
} = {}) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);

  // `{ selfieKey: { $type: 'string' } }` — not `{ $ne: null }` — because that
  // is the exact partialFilterExpression on the (selfieKey, at) index
  // (AttendanceMark.js). Mongo's planner only recognises a query predicate as
  // satisfying a partial index for a narrow set of operators ($eq, $exists,
  // $gt/$gte/$lt/$lte, $type, $in); $ne is not among them, so a `$ne: null`
  // filter here would silently fall back to a full collection scan.
  const stale = await AttendanceMark.find({ selfieKey: { $type: 'string' }, at: { $lt: cutoff } })
    .select('_id selfieKey')
    .limit(BATCH)
    .lean();

  let purged = 0;
  let failed = 0;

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
    purged += 1;
  }

  return { scanned: stale.length, purged, failed };
}
