import OpsTaskTemplate from '../models/OpsTaskTemplate.js';
import { OPS_PROOFS, STAFF_ROLES } from '../models/OpsProcess.js';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';
import { staffActor } from '../services/opsActor.service.js';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Everything wrong with a submitted template, as one sentence for the owner,
 * or null when it is fine.
 *
 * Exported and pure so it is testable without Express — the same shape
 * `categoryProblem` uses in opsProcess.controller.js.
 */
export function validateTemplateBody(body = {}) {
  const title = String(body.title || '').trim();
  if (!title) return 'Give this standard a title.';

  const r = body.recurrence;
  if (!r || !RECURRENCE_KINDS.includes(r.kind)) return 'Choose how often this repeats.';
  // A weekly rule with no days, or a monthly rule with no dates, makes
  // appliesOn() false for EVERY day — the standard would exist and never once
  // produce a task. Refusing up front is the difference between "you have not
  // finished this" and a standard that silently never runs.
  if (r.kind === 'weekly' && !(r.daysOfWeek || []).length) return 'Pick at least one day of the week.';
  if (r.kind === 'monthly' && !(r.daysOfMonth || []).length) return 'Pick at least one day of the month.';
  if (r.kind === 'interval' && !(Number(r.everyNDays) > 0)) return 'Say how many days apart this repeats.';

  const a = body.assignee || {};
  if (a.kind === 'staff' && !a.staffId) return 'Choose who this is for.';
  if (a.kind === 'role' && !STAFF_ROLES.includes(a.role)) return 'Choose who this is for.';
  if (a.kind !== 'staff' && a.kind !== 'role') return 'Choose who this is for.';

  if (body.proof !== undefined && !OPS_PROOFS.includes(body.proof)) return 'Choose a valid proof kind.';

  const dueTime = String(body.dueTime || '').trim();
  if (dueTime && !TIME_RE.test(dueTime)) return 'Enter the time as HH:MM, or leave it blank.';

  return null;
}

/** The fields a caller may write. Never spread req.body into the model. */
function fieldsFrom(body) {
  return {
    title: String(body.title || '').trim(),
    details: String(body.details || '').trim(),
    assignee: body.assignee,
    proof: body.proof || 'none',
    recurrence: body.recurrence,
    dueTime: String(body.dueTime || '').trim(),
  };
}

export async function listTemplates(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const rows = await OpsTaskTemplate.find({ restaurantId }).sort({ _id: 1 }).lean();
    res.json({ templates: rows });
  } catch (err) { next(err); }
}

export async function createTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const problem = validateTemplateBody(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const doc = await OpsTaskTemplate.create({
      restaurantId,
      ...fieldsFrom(req.body),
      createdBy: await staffActor(req),
    });
    res.status(201).json({ template: doc.toObject() });
  } catch (err) { next(err); }
}

export async function updateTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const problem = validateTemplateBody(req.body);
    if (problem) return res.status(400).json({ error: problem });
    // restaurantId in the FILTER: another outlet's template must miss, not
    // match-then-fail.
    const doc = await OpsTaskTemplate.findOneAndUpdate(
      { _id: req.params.tplId, restaurantId },
      { $set: { ...fieldsFrom(req.body), isActive: req.body.isActive !== false } },
      { new: true },
    );
    if (!doc) return res.status(404).json({ error: 'Standard not found.' });
    // Already-materialised tasks are NOT rewritten. They snapshotted their
    // content on purpose — editing the standard changes what happens next
    // week, never what last week says happened.
    res.json({ template: doc.toObject() });
  } catch (err) { next(err); }
}

export async function deleteTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const doc = await OpsTaskTemplate.findOneAndDelete({ _id: req.params.tplId, restaurantId });
    if (!doc) return res.status(404).json({ error: 'Standard not found.' });
    // Tasks already materialised from it survive, with their snapshot intact.
    res.json({ ok: true });
  } catch (err) { next(err); }
}
