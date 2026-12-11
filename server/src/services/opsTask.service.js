import OpsTask from '../models/OpsTask.js';
import OpsTaskTemplate from '../models/OpsTaskTemplate.js';
import { appliesOn } from './opsRecurrence.service.js';

/**
 * The document body a materialised instance is inserted with.
 *
 * Deliberately EXCLUDES restaurantId, templateId and dueYmd: those three are
 * the upsert's filter, and MongoDB applies filter equalities to the inserted
 * document already. Repeating them inside `$setOnInsert` is a path conflict,
 * not a harmless duplicate — the same reason `materialiseRun` passes only
 * `entries`.
 *
 * Everything here is a SNAPSHOT. Editing the template later must not rewrite
 * what last month says happened.
 */
export function snapshotFromTemplate(tpl, ymd) {
  const assignee = tpl.assignee?.toObject ? tpl.assignee.toObject() : { ...(tpl.assignee || { kind: 'role' }) };
  return {
    title: tpl.title,
    details: tpl.details || '',
    assignee,
    proof: tpl.proof || 'none',
    dueTime: tpl.dueTime || '',
    status: 'open',
    createdBy: { kind: 'system', userId: null, name: 'Schedule' },
    source: tpl.source || 'outlet',
    groupId: tpl.groupId || null,
    history: [{
      at: new Date(),
      actor: { kind: 'system', userId: null, name: 'Schedule' },
      action: 'created',
      detail: ymd,
    }],
  };
}

/**
 * Every active template for this outlet whose recurrence lands on `ymd`,
 * materialised into a real task.
 *
 * Lazily called — by whoever opens the Tasks screen, or by the reminder path,
 * whichever comes first. The unique partial index on {templateId, dueYmd} plus
 * this upsert is what keeps that race to one task instead of two.
 *
 * @returns {Promise<Array>} the tasks for this date, in template creation order.
 */
export async function materialiseTasks(restaurantId, ymd) {
  const templates = await OpsTaskTemplate.find({ restaurantId, isActive: true }).sort({ _id: 1 });
  const out = [];
  for (const tpl of templates) {
    if (!appliesOn(tpl.recurrence, ymd)) continue;
    const task = await OpsTask.findOneAndUpdate(
      { restaurantId, templateId: tpl._id, dueYmd: ymd },
      { $setOnInsert: snapshotFromTemplate(tpl, ymd) },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    out.push(task);
  }
  return out;
}
