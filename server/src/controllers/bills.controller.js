// Outlet Utility Bills endpoints: the bill templates, the calendar of due
// dates, and paying / skipping one month. The rules live in services/bills/;
// this file validates input, scopes everything to the URL's outlet, and maps
// service errors (which carry `.status`) onto HTTP.
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import UtilityBill, { BILL_KINDS, BILL_CYCLES } from '../models/UtilityBill.js';
import BillOccurrence from '../models/BillOccurrence.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import { localNow, periodsAround } from '../services/bills/billSchedule.js';
import {
  ensureOccurrences, applyTemplateChange, editOccurrence, listCalendar, attentionList,
} from '../services/bills/billOccurrence.service.js';
import { markPaid, markUnpaid, skipOccurrence } from '../services/bills/billPay.service.js';
import { resolveByRef } from '../services/notification.service.js';

const MAX_AMOUNT = 10_000_000;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Service errors carry `.status`; anything else is a bug for the global handler. */
function fail(err, res, next) {
  if (err?.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

const actorOf = (req) => ({ id: req.user.id, name: req.user.name || req.user.email || '', role: req.user.role });
const stampOf = (req) => ({
  userId: mongoose.Types.ObjectId.isValid(String(req.user.id)) ? req.user.id : null,
  name: req.user.name || req.user.email || '',
  role: req.user.role,
});

/** The outlet's `_id` and today's date in its own timezone. */
async function outletToday(req) {
  const r = await Restaurant.findById(req.params.restaurantId).select('settings.timezone').lean();
  if (!r) throw httpError(404, 'Not found');
  return { rid: r._id, todayYmd: localNow(r.settings?.timezone || 'Asia/Kolkata').ymd };
}

function validAmount(v) {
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

/** GET /bills?from=YYYY-MM&to=YYYY-MM → { occurrences, bills, todayYmd } */
export async function listBills(req, res, next) {
  try {
    const { rid, todayYmd } = await outletToday(req);
    const [defFrom, defTo] = periodsAround(todayYmd);
    const from = req.query.from ?? defFrom;
    const to = req.query.to ?? defTo;
    if (!PERIOD_RE.test(String(from)) || !PERIOD_RE.test(String(to)) || from > to) {
      throw httpError(400, 'from and to must be months (YYYY-MM), from not after to');
    }
    await ensureOccurrences(rid, todayYmd);
    const [occurrences, bills] = await Promise.all([
      listCalendar([rid], from, to, todayYmd),
      UtilityBill.find({ restaurantId: rid, archived: false }).sort({ name: 1 }).lean(),
    ]);
    res.json({ occurrences, bills, todayYmd });
  } catch (err) { fail(err, res, next); }
}

/** GET /bills/attention → { rows } — overdue and due within 3 days. */
export async function attention(req, res, next) {
  try {
    const { rid, todayYmd } = await outletToday(req);
    await ensureOccurrences(rid, todayYmd);
    res.json({ rows: await attentionList([rid], todayYmd) });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/templates (owner) */
export async function createTemplate(req, res, next) {
  try {
    const rid = new mongoose.Types.ObjectId(String(req.params.restaurantId));
    const fields = templateFields(req.body);
    const expenseCategoryId = req.body?.expenseCategoryId != null
      ? await checkCategory(rid, req.body.expenseCategoryId)
      : await defaultCategory(fields.kind);
    const stamp = stampOf(req);
    const bill = await UtilityBill.create({
      ...fields, restaurantId: rid, expenseCategoryId, archived: false, createdBy: stamp, updatedBy: stamp,
    });
    res.status(201).json({ bill });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /bills/templates/:id (owner) — open occurrences follow, owner edits spared. */
export async function updateTemplate(req, res, next) {
  try {
    const rid = req.params.restaurantId;
    const existing = await UtilityBill.findOne({ _id: req.params.id, restaurantId: rid }).lean();
    if (!existing) throw httpError(404, 'Bill not found');
    if (existing.archived) throw httpError(409, 'This bill is archived');
    const fields = templateFields(req.body, existing);
    // Changing the kind keeps the chosen category unless a new one is sent.
    if (req.body?.expenseCategoryId != null) fields.expenseCategoryId = await checkCategory(rid, req.body.expenseCategoryId);
    const bill = await UtilityBill.findOneAndUpdate(
      { _id: existing._id, restaurantId: rid, archived: false },
      { $set: { ...fields, updatedBy: stampOf(req) } },
      { new: true, runValidators: true }
    );
    if (!bill) throw httpError(409, 'This bill is archived');
    await applyTemplateChange(bill);
    res.json({ bill });
  } catch (err) { fail(err, res, next); }
}

/**
 * POST /bills/templates/:id/archive (owner). An archived bill must stop
 * nagging: its OPEN occurrences are skipped and their due / overdue
 * notifications resolved. Paid ones stay as the record of what was paid.
 */
export async function archiveTemplate(req, res, next) {
  try {
    const rid = req.params.restaurantId;
    const actor = actorOf(req);
    const bill = await UtilityBill.findOneAndUpdate(
      { _id: req.params.id, restaurantId: rid },
      { $set: { archived: true, updatedBy: stampOf(req) } },
      { new: true }
    );
    if (!bill) throw httpError(404, 'Bill not found');

    const open = await BillOccurrence.find({ billId: bill._id, restaurantId: rid, status: 'open' }).select('_id').lean();
    const ids = open.map((o) => o._id);
    if (ids.length) {
      const at = new Date();
      await BillOccurrence.updateMany(
        { _id: { $in: ids }, status: 'open' },
        {
          $set: { status: 'skipped', skipped: { at, byName: actor.name } },
          $push: { history: { at, byName: actor.name, action: 'skipped', from: 'open', to: 'skipped' } },
        }
      );
      const io = req.app.get('io');
      for (const id of ids) {
        try {
          await resolveByRef(io, { restaurantId: rid, type: 'bill_due', refId: id });
          await resolveByRef(io, { restaurantId: rid, type: 'bill_overdue', refId: id });
        } catch (err) {
          console.error('[bills] resolving reminders on archive failed:', err.message);
        }
      }
    }
    res.json({ bill, skipped: ids.length });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /bills/occurrences/:id — this month's amount and/or due date. */
export async function patchOccurrence(req, res, next) {
  try {
    const body = req.body || {};
    const input = {};
    if (Object.prototype.hasOwnProperty.call(body, 'amount')) {
      if (body.amount === null) input.amount = null;
      else {
        const n = validAmount(body.amount);
        if (n === null) throw httpError(400, `Amount must be greater than 0 and at most ${MAX_AMOUNT}`);
        input.amount = n;
      }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'dueDate')) input.dueDate = body.dueDate;
    const occurrence = await editOccurrence(req.params.id, req.params.restaurantId, input, actorOf(req));
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/pay — records exactly one Expense. */
export async function payOccurrence(req, res, next) {
  try {
    const { rid, todayYmd } = await outletToday(req);
    const b = req.body || {};
    const result = await markPaid({
      occId: req.params.id,
      restaurantId: rid,
      actor: actorOf(req),
      via: 'outlet',
      canManage: false,
      input: {
        amount: b.amount, paidOn: b.paidOn, mode: b.mode, cashSource: b.cashSource,
        receiptUrl: b.receiptUrl, note: b.note,
      },
      todayYmd,
      io: req.app.get('io'),
    });
    res.json(result);
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/unpay (owner) — voids the linked Expense. */
export async function unpayOccurrence(req, res, next) {
  try {
    const occurrence = await markUnpaid({ occId: req.params.id, restaurantId: req.params.restaurantId, actor: actorOf(req) });
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/** POST /bills/occurrences/:id/skip (owner) */
export async function skipOne(req, res, next) {
  try {
    const occurrence = await skipOccurrence({
      occId: req.params.id, restaurantId: req.params.restaurantId, actor: actorOf(req), io: req.app.get('io'),
    });
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}
