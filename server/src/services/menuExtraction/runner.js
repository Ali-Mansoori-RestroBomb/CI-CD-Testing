// In-process job runner for photo → menu extraction (spec #56 §5.3).
// Each file's result is written as it lands, so a restart loses at most the
// files in flight — sweepStale() marks those 'interrupted' for a retry.
import MenuExtraction from '../../models/MenuExtraction.js';
import { deps } from './deps.js';
import { discardPartialCommit } from './commitCleanup.js';

export const JOB_BUDGET_USD = 0.5;
export const STALE_MS = 10 * 60 * 1000;
export const CONCURRENCY = 3;

const f = (i, field) => `files.${i}.${field}`;

async function failFile(jobId, index, error, extra = {}) {
  await MenuExtraction.updateOne({ _id: jobId }, {
    $set: { [f(index, 'status')]: 'failed', [f(index, 'error')]: error, [f(index, 'finishedAt')]: new Date(), ...extra },
  });
}

export async function runFile(jobId, index, bytes) {
  const job = await MenuExtraction.findById(jobId).select('restaurantId files totals').lean();
  if (!job) return;
  const file = job.files[index];
  if ((job.totals?.costUsd || 0) >= JOB_BUDGET_USD) {
    await failFile(jobId, index, 'budget');
    console.error(`[menu-extraction] job ${jobId} hit the $${JOB_BUDGET_USD} cap`);
    return;
  }

  await MenuExtraction.updateOne({ _id: jobId }, {
    $set: { [f(index, 'status')]: 'extracting', [f(index, 'startedAt')]: new Date(), [f(index, 'error')]: null },
    $inc: { [f(index, 'attempts')]: 1 },
  });

  let res = null;
  try {
    res = await deps.extract({
      restaurant_id: String(job.restaurantId),
      file_index: index,
      mime_type: file.mime,
      filename: file.name,
      data_b64: bytes.toString('base64'),
      hints: { currency: 'INR' },
    });
  } catch (err) {
    console.error('[menu-extraction] extract threw:', err.message);
  }

  const usage = res?.usage || null;
  const inc = usage
    ? { 'totals.costUsd': usage.cost_usd || 0, 'totals.tokensIn': usage.tokens_in || 0, 'totals.tokensOut': usage.tokens_out || 0 }
    : {};

  if (res?.ok) {
    const { page_quality, categories, items } = res;
    await MenuExtraction.updateOne({ _id: jobId }, {
      $set: {
        [f(index, 'status')]: 'done',
        [f(index, 'result')]: { page_quality, categories, items },
        [f(index, 'usage')]: usage,
        [f(index, 'issues')]: page_quality?.issues || [],
        [f(index, 'finishedAt')]: new Date(),
      },
      ...(usage ? { $inc: inc } : {}),
    });
    return;
  }
  await failFile(jobId, index, res ? res.error_code || 'provider_error' : 'brain_unreachable', {
    [f(index, 'issues')]: res?.issues || [],
    [f(index, 'usage')]: usage,
  });
  if (usage) await MenuExtraction.updateOne({ _id: jobId }, { $inc: inc });
}

export async function finalizeIfDone(jobId) {
  await MenuExtraction.updateOne(
    { _id: jobId, status: 'extracting', files: { $not: { $elemMatch: { status: { $in: ['queued', 'extracting'] } } } } },
    { $set: { status: 'review' } }
  );
}

/** @param {Buffer[]} buffers index-aligned with job.files; null entries are skipped */
export async function runJob(jobId, buffers) {
  const queue = buffers.map((b, i) => [i, b]).filter(([, b]) => b);
  const worker = async () => {
    while (queue.length) {
      const [i, bytes] = queue.shift();
      await runFile(jobId, i, bytes);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  await finalizeIfDone(jobId);
}

export async function sweepStale({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - STALE_MS);
  const stuck = { $or: [
    { status: 'extracting', startedAt: { $lt: cutoff } },
    { status: 'queued', queuedAt: { $lt: cutoff } },
  ] };
  const jobs = await MenuExtraction.find({ status: 'extracting', files: { $elemMatch: stuck } }).select('files').lean();
  let failed = 0;
  for (const job of jobs) {
    const set = {};
    job.files.forEach((file, i) => {
      const old = (file.status === 'extracting' && file.startedAt < cutoff) || (file.status === 'queued' && file.queuedAt < cutoff);
      if (old) {
        set[f(i, 'status')] = 'failed';
        set[f(i, 'error')] = 'interrupted';
        set[f(i, 'finishedAt')] = now;
        failed++;
      }
    });
    await MenuExtraction.updateOne({ _id: job._id }, { $set: set });
    await finalizeIfDone(job._id);
  }
  // Every file terminal but finalizeIfDone never ran (crash between the last file and
  // the finalize): nothing will ever move the job, so move it now.
  const orphaned = await MenuExtraction.find({
    status: 'extracting', files: { $not: { $elemMatch: { status: { $in: ['queued', 'extracting'] } } } },
  }).select('_id').lean();
  for (const job of orphaned) await finalizeIfDone(job._id);
  // A crash mid-commit/undo leaves the job locked; hand it back so requests stop getting 409.
  const stuckCommits = await MenuExtraction.find({ status: 'committing', updatedAt: { $lt: cutoff } }).select('restaurantId commit.connectImportId').lean();
  for (const job of stuckCommits) await discardPartialCommit(job);
  await MenuExtraction.updateMany({ status: 'undoing', updatedAt: { $lt: cutoff } }, { $set: { status: 'committed' } });
  return failed;
}
