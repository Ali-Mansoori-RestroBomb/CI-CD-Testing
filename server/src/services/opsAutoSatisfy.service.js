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
export async function markAutoSatisfied(restaurantId, source, opts = {}) {
  try {
    if (!restaurantId || !AUTO_SOURCES.includes(source)) return;
    // `opts` destructured INSIDE the try, not in the parameter list: a
    // parameter default (`= {}`) only fires for `undefined`, so a caller
    // passing `null` as the third argument (e.g. a stray options variable)
    // would throw during parameter binding — outside this function's own
    // try/catch — and break the never-throws contract. Optional-chaining a
    // plain local never throws, whatever `opts` turns out to be.
    const rawDate = opts?.date;
    // Shape-only checks accept impossible dates ('2026-02-30'); isValidYmd
    // round-trips through the calendar the same way opsRun.controller.js's
    // getToday does, so a bad caller-supplied date falls back to today
    // instead of silently materialising a run under a date that never
    // happened.
    const ymd = isValidYmd(rawDate) ? String(rawDate) : todayIST();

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
          {
            _id: run._id,
            // restaurantId here too, not just on the run this _id came from
            // (materialiseRun already scoped it) — every other query in this
            // feature carries the tenant in its own filter, and this file
            // family has documented IDOR history.
            restaurantId,
            // $elemMatch correlates BOTH conditions to the SAME array
            // element. Two separate 'entries.taskId'/'entries.status' clauses
            // are independent predicates over the whole array — either can be
            // satisfied by a different element, so they can match a doc whose
            // taskId entry is already done and whose UNRELATED sibling entry
            // happens to be pending, and `entries.$` binding under such an
            // uncorrelated filter is not a documented contract (it could
            // legally bind to either element — including a human task, which
            // would then be permanently stamped done/auto/'System', since
            // there is no un-tick for an autoSource task).
            entries: { $elemMatch: { taskId: entry.taskId, status: 'pending' } },
          },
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
