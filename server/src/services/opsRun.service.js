import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { appliesOn } from './opsRecurrence.service.js';

/**
 * The entries a process produces on one date.
 *
 * Pure — no database — so every filtering and snapshotting rule is testable
 * with plain objects.
 *
 * Each entry SNAPSHOTS its task's label, category, proof and autoSource.
 * Referencing the task instead would mean renaming or deleting it rewrote
 * history, and an operations log that changes retroactively is worse than
 * none. `autoSource` joins that snapshot for the same reason plus one more
 * (task-7 review, Important 2): unlike `auto` (only ever true once the system
 * has actually fired), `autoSource` is what lets a STILL-PENDING task be told
 * apart from an ordinary hand-tickable one before that first firing.
 */
export function buildEntries(process, ymd) {
  return (process.tasks || [])
    .filter((t) => appliesOn(t.recurrence, ymd))
    .map((t) => ({
      taskId: t._id,
      label: t.label,
      category: t.category,
      // Falls back to the key so a task pointing at a category that no longer
      // exists still renders under something readable rather than crashing
      // materialisation for the whole process.
      categoryLabel:
        (process.categories || []).find((c) => c.key === t.category)?.label || t.category,
      assignee: t.assignee ? { ...(t.assignee.toObject?.() ?? t.assignee) } : undefined,
      proof: t.proof || 'none',
      status: 'pending',
      auto: false,
      autoSource: t.autoSource || undefined,
    }));
}

/**
 * The run for one process on one date, creating it on first touch.
 *
 * `$setOnInsert` with `upsert` rather than find-then-create: a page-open and an
 * auto-event can both be the first touch of a day, and the unique index on
 * (restaurantId, processId, date) plus this upsert is what keeps that race to
 * one run instead of two.
 *
 * @returns {Promise<OpsRun|null>} null when the process is missing, inactive,
 *   or belongs to another outlet.
 */
export async function materialiseRun(restaurantId, processId, ymd) {
  // restaurantId in the FILTER: another outlet's process must miss, not
  // match-then-fail.
  const process = await OpsProcess.findOne({ _id: processId, restaurantId, isActive: true });
  if (!process) return null;

  return OpsRun.findOneAndUpdate(
    { restaurantId, processId: process._id, date: ymd },
    { $setOnInsert: { entries: buildEntries(process, ymd) } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

/** Every active process for this outlet, materialised for the date. */
export async function materialiseAll(restaurantId, ymd) {
  const processes = await OpsProcess.find({ restaurantId, isActive: true }).select('_id').lean();
  const runs = [];
  for (const p of processes) {
    const run = await materialiseRun(restaurantId, p._id, ymd);
    if (run) runs.push(run);
  }
  return runs;
}
