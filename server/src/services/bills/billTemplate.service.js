// Bill templates (the recurring UtilityBill): validation, create, update and
// archive. Shared by the outlet routes (bills.controller.js) and the chain
// console (groupBills.controller.js) so both sides apply exactly one rule set.
// Errors carry `.status`; callers map them onto HTTP.
import mongoose from 'mongoose';
import UtilityBill, { BILL_KINDS, BILL_CYCLES } from '../../models/UtilityBill.js';
import BillOccurrence from '../../models/BillOccurrence.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import Restaurant from '../../models/Restaurant.js';
import { applyTemplateChange } from './billOccurrence.service.js';
import { businessToday, fallsInPeriod } from './billSchedule.js';
import { resolveByRef } from '../notification.service.js';

export const MAX_AMOUNT = 10_000_000;

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** `actor` is `{ id, name, role }`; the stored stamp keeps the id only when it is a real ObjectId. */
const stampOf = (actor = {}) => ({
  userId: mongoose.Types.ObjectId.isValid(String(actor.id)) ? actor.id : null,
  name: actor.name || '',
  role: actor.role || '',
});

export function validAmount(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) && n > 0 && n <= MAX_AMOUNT ? n : null;
}

function optionalText(v, field) {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v !== 'string') throw httpError(400, `${field} must be text`);
  const t = v.trim();
  if (t.length > 120) throw httpError(400, `${field} must be 120 characters or fewer`);
  return t;
}

/**
 * Whitelist + validate template fields. `existing` (PATCH) supplies the
 * current values so cross-field rules (startMonth unless monthly) are checked
 * on the merged result. Unknown fields are dropped silently.
 */
function templateFields(body = {}, existing = null) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  if (!existing || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw httpError(400, 'Name is required');
    if (name.length > 80) throw httpError(400, 'Name must be 80 characters or fewer');
    out.name = name;
  }
  if (!existing || has('kind')) {
    if (!BILL_KINDS.includes(body.kind)) throw httpError(400, 'Invalid bill kind');
    out.kind = body.kind;
  }
  if (has('cycle') || !existing) {
    const cycle = body.cycle ?? 'monthly';
    if (!BILL_CYCLES.includes(cycle)) throw httpError(400, 'Invalid cycle');
    out.cycle = cycle;
  }
  if (!existing || has('dueDay')) {
    if (!Number.isInteger(body.dueDay) || body.dueDay < 1 || body.dueDay > 31) {
      throw httpError(400, 'Due day must be a whole number from 1 to 31');
    }
    out.dueDay = body.dueDay;
  }
  const cycle = out.cycle ?? existing?.cycle ?? 'monthly';
  if (has('startMonth') && body.startMonth !== null && body.startMonth !== undefined) {
    if (!Number.isInteger(body.startMonth) || body.startMonth < 1 || body.startMonth > 12) {
      throw httpError(400, 'Start month must be a whole number from 1 to 12');
    }
    out.startMonth = body.startMonth;
  }
  const startMonth = has('startMonth') ? out.startMonth : existing?.startMonth;
  if (cycle !== 'monthly' && !startMonth) throw httpError(400, 'Start month is required unless the cycle is monthly');

  if (!existing || has('usualAmount')) {
    if (body.usualAmount === null || body.usualAmount === undefined) {
      out.usualAmount = null;
    } else {
      const n = validAmount(body.usualAmount);
      if (n === null) throw httpError(400, `Usual amount must be greater than 0 and at most ${MAX_AMOUNT}`);
      out.usualAmount = n;
    }
  }
  const paidTo = optionalText(body.paidTo, 'Paid to');
  if (paidTo !== undefined) out.paidTo = paidTo;
  const accountRef = optionalText(body.accountRef, 'Account / consumer number');
  if (accountRef !== undefined) out.accountRef = accountRef;
  return out;
}

/** A supplied category must be global or this outlet's, an expense category, not archived. */
async function checkCategory(rid, id) {
  if (!mongoose.Types.ObjectId.isValid(String(id))) throw httpError(400, 'Invalid expense category');
  const ok = await ExpenseCategory.exists({
    _id: id, restaurantId: { $in: [null, rid] }, kind: 'expense', archived: { $ne: true },
  });
  if (!ok) throw httpError(400, 'Invalid expense category');
  return id;
}

/** Default category by kind: rent → global "Rent", everything else → global "Utilities". */
async function defaultCategory(kind) {
  const name = kind === 'rent' ? 'Rent' : 'Utilities';
  const cat = await ExpenseCategory.findOne({ restaurantId: null, name, kind: 'expense', archived: { $ne: true } })
    .select('_id').lean();
  if (!cat) throw httpError(400, `No "${name}" expense category exists — pick a category for this bill`);
  return cat._id;
}

/** Create a bill template for one outlet. Returns the saved bill. */
export async function createTemplate(restaurantId, input = {}, actor = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const fields = templateFields(input);
  const expenseCategoryId = input?.expenseCategoryId != null
    ? await checkCategory(rid, input.expenseCategoryId)
    : await defaultCategory(fields.kind);
  const stamp = stampOf(actor);
  // The first occurrence is never due before today (UtilityBill.startsOn).
  const outlet = await Restaurant.findById(rid).select('settings.timezone settings.businessDayStart').lean();
  return UtilityBill.create({
    ...fields, restaurantId: rid, expenseCategoryId, archived: false, startsOn: businessToday(outlet),
    createdBy: stamp, updatedBy: stamp,
  });
}

/** Edit a template; its open occurrences follow, owner edits spared. Returns the bill. */
export async function updateTemplate(restaurantId, id, input = {}, actor = {}) {
  const rid = restaurantId;
  const existing = await UtilityBill.findOne({ _id: id, restaurantId: rid }).lean();
  if (!existing) throw httpError(404, 'Bill not found');
  if (existing.archived) throw httpError(409, 'This bill is archived');
  const fields = templateFields(input, existing);
  // Changing the kind keeps the chosen category unless a new one is sent.
  if (input?.expenseCategoryId != null) fields.expenseCategoryId = await checkCategory(rid, input.expenseCategoryId);
  const bill = await UtilityBill.findOneAndUpdate(
    { _id: existing._id, restaurantId: rid, archived: false },
    { $set: { ...fields, updatedBy: stampOf(actor) } },
    { new: true, runValidators: true }
  );
  if (!bill) throw httpError(409, 'This bill is archived');
  await applyTemplateChange(bill);
  if (bill.cycle !== existing.cycle || bill.startMonth !== existing.startMonth) {
    await skipOffCycle(bill, actor);
  }
  return bill;
}

/**
 * After a cycle / start-month change: open, unedited occurrences in months the
 * bill no longer falls in are skipped (history 'skipped', by the editor) and
 * their reminders resolved. Skipped, not deleted, so the change is on record.
 * An occurrence the owner edited is left open for them to decide.
 */
async function skipOffCycle(bill, actor = {}) {
  const open = await BillOccurrence.find({
    billId: bill._id, status: 'open', editedAmount: { $ne: true }, editedDueDate: { $ne: true },
  }).select('periodKey').lean();
  const off = open.filter((o) => !fallsInPeriod(bill, o.periodKey));
  const at = new Date();
  const byName = actor.name || '';
  for (const { _id } of off) {
    const r = await BillOccurrence.updateOne(
      { _id, status: 'open', editedAmount: { $ne: true }, editedDueDate: { $ne: true } },
      {
        $set: { status: 'skipped', skipped: { at, byName } },
        $push: { history: { at, byName, action: 'skipped', from: 'open', to: 'skipped' } },
      }
    );
    if (!r.modifiedCount) continue;
    try {
      await resolveByRef(null, { restaurantId: bill.restaurantId, type: 'bill_due', refId: _id });
      await resolveByRef(null, { restaurantId: bill.restaurantId, type: 'bill_overdue', refId: _id });
    } catch (err) {
      console.error('[bills] resolving reminders on cycle change failed:', err.message);
    }
  }
}

/**
 * Archive a template. An archived bill must stop nagging: its OPEN
 * occurrences are skipped and their due / overdue notifications resolved.
 * Paid ones stay as the record of what was paid.
 *
 * The skip is one updateMany on `{ billId, status: 'open' }`, not a list of
 * ids read first — an occurrence inserted between that read and the write
 * would otherwise stay open on an archived bill. The rows it touched are then
 * found by the skip's own timestamp, to resolve their reminders.
 *
 * @returns {{ bill, skipped: number }}
 */
export async function archiveTemplate(restaurantId, id, actor = {}, io = null) {
  const rid = restaurantId;
  const bill = await UtilityBill.findOneAndUpdate(
    { _id: id, restaurantId: rid },
    { $set: { archived: true, updatedBy: stampOf(actor) } },
    { new: true }
  );
  if (!bill) throw httpError(404, 'Bill not found');

  const at = new Date();
  const byName = actor.name || '';
  const r = await BillOccurrence.updateMany(
    { billId: bill._id, restaurantId: rid, status: 'open' },
    {
      $set: { status: 'skipped', skipped: { at, byName } },
      $push: { history: { at, byName, action: 'skipped', from: 'open', to: 'skipped' } },
    }
  );
  const skipped = r.modifiedCount || 0;
  if (skipped) {
    const touched = await BillOccurrence.find({ billId: bill._id, restaurantId: rid, status: 'skipped', 'skipped.at': at })
      .select('_id').lean();
    for (const { _id } of touched) {
      try {
        await resolveByRef(io, { restaurantId: rid, type: 'bill_due', refId: _id });
        await resolveByRef(io, { restaurantId: rid, type: 'bill_overdue', refId: _id });
      } catch (err) {
        console.error('[bills] resolving reminders on archive failed:', err.message);
      }
    }
  }
  return { bill, skipped };
}
