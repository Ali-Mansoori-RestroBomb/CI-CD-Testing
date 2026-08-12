import OpsProcess, { AUTO_SOURCES } from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { materialiseRun } from './opsRun.service.js';
import { isValidYmd } from './opsRecurrence.service.js';

/** Today in IST, the business date the rest of the product uses. Same private
 *  copy as opsRun.controller.js — not refactored into a shared export here so
 *  Task 5's already-tested controller is left untouched by this task. */
function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * Mark every task fed by `source` as done for this outlet's day.
 *
 * **Never throws.** This hangs off stock submits, expenses and day close — an
 * ops-marking failure must not roll back the work it is observing. Same
 * contract as `record` in chainAudit.service.js.
 *
 * Idempotent: a task already done is left exactly as it is, timestamp
 * included, so a second signal on the same day does not rewrite when it
 * happened.
 */
export async function markAutoSatisfied(restaurantId, source, { date } = {}) {
  try {
    if (!restaurantId || !AUTO_SOURCES.includes(source)) return;
    // Shape-only checks accept impossible dates ('2026-02-30'); isValidYmd
    // round-trips through the calendar the same way opsRun.controller.js's
    // getToday does, so a bad caller-supplied date falls back to today
    // instead of silently materialising a run under a date that never
    // happened.
    const ymd = isValidYmd(date) ? String(date) : todayIST();

    const processes = await OpsProcess.find({
      restaurantId,
      isActive: true,
      'tasks.autoSource': source,
    }).select('_id tasks').lean();

    for (const p of processes) {
      const run = await materialiseRun(restaurantId, p._id, ymd);
      if (!run) continue;
      const taskIds = new Set(
        p.tasks.filter((t) => t.autoSource === source).map((t) => String(t._id)),
      );
      // One conditional update per entry, filtered on still-pending so an
      // already-marked task keeps its original timestamp.
      for (const entry of run.entries) {
        if (!taskIds.has(String(entry.taskId)) || entry.status !== 'pending') continue;
        await OpsRun.updateOne(
          { _id: run._id, 'entries.taskId': entry.taskId, 'entries.status': 'pending' },
          { $set: {
            'entries.$.status': 'done',
            'entries.$.auto': true,
            'entries.$.doneAt': new Date(),
            'entries.$.doneByName': 'System',
          } },
        );
      }
    }
  } catch {
    // Swallowed on purpose — see the docblock.
  }
}
