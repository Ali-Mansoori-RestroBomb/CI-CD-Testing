// Deletes uploaded menu photos 30 days after a job last changed (spec #56 §10).
// The job row survives; only the storage objects and their keys/urls go.
import MenuExtraction from '../../models/MenuExtraction.js';
import { deps } from './deps.js';

export const RETENTION_DAYS = 30;
const BATCH = 200;

export async function purgeOldExtractionFiles({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86400000);
  const jobs = await MenuExtraction.find({
    updatedAt: { $lt: cutoff },
    status: { $nin: ['extracting', 'committing', 'undoing'] },
    filesPurgedAt: { $exists: false },
  }).select('files').limit(BATCH).lean();

  let deleted = 0;
  let failed = 0;
  let purgedJobs = 0;
  for (const job of jobs) {
    const set = {};
    let jobFailed = false;
    for (const [i, file] of job.files.entries()) {
      if (!file.storageKey) continue;
      try {
        await deps.deleteObject(file.storageKey);
        set[`files.${i}.storageKey`] = null;
        set[`files.${i}.url`] = null;
        deleted++;
      } catch (err) {
        jobFailed = true;
        failed++;
        console.error(`[menu-extraction-purge] ${file.storageKey}: ${err.message}`);
      }
    }
    if (!jobFailed) {
      set.filesPurgedAt = now;
      purgedJobs++;
    }
    if (Object.keys(set).length) {
      // timestamps:false — a purge must not reset the job's own retention clock.
      await MenuExtraction.updateOne({ _id: job._id }, { $set: set }, { timestamps: false });
    }
  }
  return { jobs: purgedJobs, deleted, failed };
}
