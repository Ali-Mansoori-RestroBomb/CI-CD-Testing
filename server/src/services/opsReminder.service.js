import Restaurant from '../models/Restaurant.js';
import OpsRun from '../models/OpsRun.js';
import OpsTask from '../models/OpsTask.js';
import OpsProcess from '../models/OpsProcess.js';
import OpsReminderLog from '../models/OpsReminderLog.js';
import { dueInstantMs, todayYmd } from './opsRecurrence.service.js';
import { materialiseAll } from './opsRun.service.js';
import { materialiseTasks } from './opsTask.service.js';
import { loadRosterAndAttendance } from './opsJudgeInputs.service.js';
import { onDuty, isExcused } from './opsOnDuty.service.js';
import { sendToStaff } from './fcm.service.js';
import { createNotification } from './notification.service.js';
import { assignedToUser, isUnassigned } from '../controllers/opsTask.controller.js';

const SOON_MS = 15 * 60 * 1000;
/** Overdue pings stop an hour after the due time: a late nag about a long-dead
 *  item is noise, and it keeps the first run on a newly enabled store quiet. */
const OVERDUE_WINDOW_MS = 60 * 60 * 1000;

/** The one place that decides which reminder (if any) an item is due for. */
function reminderKind(dueMs, nowMs) {
  const diff = dueMs - nowMs;
  if (diff > 0 && diff <= SOON_MS) return 'due_soon';
  if (diff <= 0 && -diff <= OVERDUE_WINDOW_MS) return 'overdue';
  return null;
}

/**
 * Who a reminder about this item goes to: the named assignee if they are on
 * duty, else the on-duty members of the assigned role. "Mine" is
 * assignedToUser, the same rule the staff app's My Ops uses. Unassigned items
 * get nobody - there is no one to nag.
 */
function recipientsOf(assignee, roster, attendance) {
  if (isUnassigned(assignee)) return [];
  return onDuty(roster, attendance)
    .filter((p) => assignedToUser(assignee, { id: p.staffId, role: p.role }))
    .map((p) => String(p.staffId));
}

/**
 * PURE. What to send right now.
 *
 *   items       [{ itemRef, assignee, dueYmd, dueTime, done }] - dueTime '' means
 *               no promise was made, so nothing to remind about
 *   roster      [{ staffId, name, role }]
 *   attendance  Map<staffId, status> (see opsOnDuty.service)
 *   managers    staffIds of on-duty managers/supervisors; pinged at `overdue`
 *   now         Date
 *
 * due_soon: 0 < due - now <= 15 min. overdue: now >= due. Done items never.
 */
export function planReminders({ items = [], roster = [], attendance = new Map(), managers = [], now = new Date() }) {
  const nowMs = now.getTime();
  const out = [];
  for (const item of items) {
    if (item.done || !item.dueTime || isUnassigned(item.assignee)) continue;
    const due = dueInstantMs(item.dueYmd, item.dueTime);
    if (due == null) continue;
    const kind = reminderKind(due, nowMs);
    if (!kind) continue;

    const who = new Set(recipientsOf(item.assignee, roster, attendance));
    if (kind === 'overdue') for (const m of managers) who.add(String(m));
    for (const staffId of who) out.push({ itemRef: item.itemRef, staffId, kind });
  }
  return out;
}

const COPY = {
  due_soon: (label) => ({ title: 'Due in 15 minutes', body: label }),
  overdue: (label) => ({ title: 'Overdue', body: label }),
};

/** Insert-first de-dup: true only for the caller whose insert won the unique index. */
async function claim(restaurantId, itemRef, staffId, kind) {
  try {
    await OpsReminderLog.create({ restaurantId, itemRef, staffId, kind });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

/** Today's open Ops items for one outlet, shaped for planReminders. */
async function loadItems(restaurantId, ymd) {
  await materialiseAll(restaurantId, ymd);
  await materialiseTasks(restaurantId, ymd);
  const [runs, tasks] = await Promise.all([
    OpsRun.find({ restaurantId, date: ymd }).lean(),
    OpsTask.find({ restaurantId, dueYmd: ymd }).lean(),
  ]);
  const processes = await OpsProcess.find({ _id: { $in: runs.map((r) => r.processId) } }).select('categories').lean();
  const dueByCategory = new Map(processes.map((p) => [
    String(p._id), new Map((p.categories || []).map((c) => [c.key, c.dueBy || ''])),
  ]));

  const items = [];
  for (const run of runs) {
    const cats = dueByCategory.get(String(run.processId));
    for (const e of run.entries || []) {
      if (e.auto) continue; // the system ticks these, not a person
      items.push({
        itemRef: `run:${run._id}:${e.taskId}`,
        label: e.label || '',
        assignee: e.assignee || null,
        dueYmd: ymd,
        dueTime: cats?.get(e.category) || '',
        done: e.status === 'done',
      });
    }
  }
  for (const t of tasks) {
    items.push({
      itemRef: `task:${t._id}`,
      label: t.title || '',
      assignee: t.assignee || null,
      dueYmd: t.dueYmd,
      dueTime: t.dueTime || '',
      // OpsTask has no cancelled/void state (open|submitted|accepted|flagged), so
      // done is the only terminal one; flagged is actionable again.
      done: t.status === 'submitted' || t.status === 'accepted',
    });
  }
  return items;
}

/**
 * One outlet's reminder pass. Safe to run every few minutes: each
 * (item, person, kind) is claimed in OpsReminderLog before anything is sent.
 */
export async function runReminders(restaurantId, now = new Date()) {
  const ymd = todayYmd('Asia/Kolkata', now);
  const [items, { roster, attendance }] = await Promise.all([loadItems(restaurantId, ymd), loadRosterAndAttendance(restaurantId, ymd)]);

  const managers = onDuty(roster, attendance)
    .filter((p) => p.role === 'manager' || p.role === 'supervisor')
    .map((p) => p.staffId);
  const plan = planReminders({ items, roster, attendance, managers, now });
  const labelOf = new Map(items.map((i) => [i.itemRef, i.label]));

  let sent = 0;
  for (const r of plan) {
    if (!(await claim(restaurantId, r.itemRef, r.staffId, r.kind))) continue;
    const { title, body } = COPY[r.kind](labelOf.get(r.itemRef) || 'Ops item');
    try {
      await sendToStaff(restaurantId, [r.staffId], { title, body, data: { type: 'ops_reminder', kind: r.kind } });
      sent += 1;
    } catch (err) { // already claimed: at-most-once beats retrying; keep going for the rest
      console.error('[ops-reminder] send failed', String(r.staffId), err.message);
    }
  }

  // Nobody senior to tell: the owner's dashboard bell. The owner's user id IS
  // the restaurant id; it keys the same once-only log.
  let ownerAlerts = 0;
  if (!managers.length) {
    const overdue = items.filter((i) => !i.done && i.dueTime && !isUnassigned(i.assignee)
      && reminderKind(dueInstantMs(i.dueYmd, i.dueTime) ?? Infinity, now.getTime()) === 'overdue');
    for (const i of overdue) {
      if (!(await claim(restaurantId, i.itemRef, restaurantId, 'overdue'))) continue;
      await createNotification(null, {
        restaurantId,
        type: 'ops_overdue',
        title: 'Ops item overdue',
        body: i.label,
        severity: 'warning',
        deepLink: '/ops',
      }).catch((err) => console.error('[ops-reminder] owner notification failed', err.message));
      ownerAlerts += 1;
    }
  }
  return { sent, ownerAlerts };
}

/** Every outlet with both the staff app and Ops switched on. */
export async function runAllReminders(now = new Date()) {
  const stores = await Restaurant.find({ 'flags.staffApp': true, 'flags.ops': true }, '_id').lean();
  let sent = 0;
  for (const s of stores) {
    try {
      sent += (await runReminders(s._id, now)).sent;
    } catch (err) {
      console.error('[ops-reminder] store failed', String(s._id), err.message);
    }
  }
  return { stores: stores.length, sent };
}
