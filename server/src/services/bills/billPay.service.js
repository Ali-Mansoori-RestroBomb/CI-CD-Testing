import mongoose from 'mongoose';
import UtilityBill from '../../models/UtilityBill.js';
import BillOccurrence from '../../models/BillOccurrence.js';
import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import { createExpenseRecord } from '../expenseCreate.service.js';
import { voidExpenseRecord } from '../expenseVoid.service.js';
import { resolveByRef } from '../notification.service.js';
import { paidOnInstant } from './billSchedule.js';

const OUTLET_MODES = ['cash', 'upi', 'card', 'bank'];
// A chain-console payment never touches a drawer — no cash from the chain.
const CHAIN_MODES = ['upi', 'card', 'bank'];
const CASH_SOURCES = ['drawer', 'reserve'];
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function isRealYmd(s) {
  if (typeof s !== 'string' || !YMD_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 'YYYY-MM' → 'Oct 2026' (en-IN short month). */
function monthLabel(periodKey) {
  const [y, m] = String(periodKey).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The 409 for an occurrence that is no longer open. */
function notOpen(occ) {
  if (occ?.status === 'skipped') return httpError(409, 'This bill was skipped');
  return httpError(409, `Already marked paid by ${occ?.paid?.byName || 'someone'}`);
}

/**
 * The live Expense that THIS payment made for `occ`, found from the Expense
 * side (Expense.billOccurrenceId) — for when the paid.expenseId link write was
 * lost. Only an Expense created at or after the claim counts: an earlier
 * payment's rejected (not voided) row also names this occurrence, and must
 * never be mistaken for this one.
 */
async function expenseOfClaim(occId, restaurantId, claimedAt) {
  if (!claimedAt) return null;
  return Expense.findOne({
    // $type spelled out: the index is partial on { $type: 'objectId' }, and the
    // planner only uses it when the query states that predicate too.
    billOccurrenceId: { $eq: occId, $type: 'objectId' },
    restaurantId,
    'voided.isVoided': { $ne: true },
    createdAt: { $gte: claimedAt },
  }).sort({ createdAt: -1 }).lean();
}

/** Stop the bill's reminders: resolve its open due / overdue notifications. Best-effort. */
async function resolveReminders(io, restaurantId, occId) {
  try {
    await resolveByRef(io, { restaurantId, type: 'bill_due', refId: occId });
    await resolveByRef(io, { restaurantId, type: 'bill_overdue', refId: occId });
  } catch (err) {
    console.error('[bills] resolving reminders failed:', err.message);
  }
}

/**
 * Mark one occurrence paid and record exactly one Expense for it.
 *
 * Exactly once: the occurrence is CLAIMED (open → paid, expenseId null) with a
 * conditional update before the Expense exists, so of two simultaneous taps one
 * wins and the other gets 409 naming who paid. If creating the Expense then
 * throws, the claim is rolled back — filtered on `paid.expenseId: null`, so it
 * can only undo its own unfinished claim — and the bill can be paid again;
 * UNLESS this payment's Expense does exist (the throw came after the write),
 * in which case the claim stays and is linked. If the link write itself is
 * lost, markUnpaid and reopenForExpense find the Expense from its
 * billOccurrenceId instead (expenseOfClaim).
 *
 * `todayYmd` is the outlet's BUSINESS date (billSchedule.businessToday) and
 * `timeZone` its settings.timezone: paid today → occurredAt is now, so cash
 * lands in the shift that is open; back-dated → noon there (paidOnInstant).
 *
 * `createExpense` and `now` are injectable for tests only.
 */
export async function markPaid(
  { occId, restaurantId, actor = {}, via = 'outlet', canManage = false, input = {}, todayYmd, timeZone = 'Asia/Kolkata', io = null },
  { createExpense = createExpenseRecord, now = () => new Date() } = {},
) {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'Amount must be greater than 0');
  if (amount > 10_000_000) throw httpError(400, 'Amount exceeds the maximum of 10000000');
  if (!isRealYmd(input.paidOn)) throw httpError(400, 'Paid date must be a valid date');
  if (!isRealYmd(todayYmd)) throw httpError(400, 'Invalid today date');
  if (input.paidOn > todayYmd) throw httpError(400, 'Paid date cannot be in the future');
  const mode = String(input.mode || '');
  if (!(via === 'chain' ? CHAIN_MODES : OUTLET_MODES).includes(mode)) throw httpError(400, 'Invalid payment mode');
  let cashSource;
  if (mode === 'cash') {
    cashSource = input.cashSource || 'drawer';
    if (!CASH_SOURCES.includes(cashSource)) throw httpError(400, 'Invalid cash source');
  }

  if (!mongoose.Types.ObjectId.isValid(String(occId))) throw httpError(404, 'Bill occurrence not found');
  const occ = await BillOccurrence.findOne({ _id: occId, restaurantId }).lean();
  if (!occ) throw httpError(404, 'Bill occurrence not found');
  if (occ.status !== 'open') throw notOpen(occ);
  const bill = await UtilityBill.findOne({ _id: occ.billId, restaurantId }).lean();
  if (!bill) throw httpError(404, 'Bill not found');

  // A bad category must never reach the claim: createExpenseRecord does not
  // check that the category exists, so check it here.
  const catOk = await ExpenseCategory.exists({
    _id: bill.expenseCategoryId,
    restaurantId: { $in: [null, restaurantId] },
    kind: 'expense',
    archived: { $ne: true },
  });
  if (!catOk) throw httpError(400, "This bill's expense category no longer exists — edit the bill and pick a category");

  const role = via === 'chain' ? 'chain' : (actor.role || '');
  const at = new Date();
  const claimed = await BillOccurrence.findOneAndUpdate(
    { _id: occId, restaurantId, status: 'open' },
    {
      $set: {
        status: 'paid',
        paid: {
          at, byName: actor.name || '', byRole: role, amount, mode,
          ...(mode === 'cash' ? { cashSource } : {}),
          expenseId: null, via,
        },
      },
    },
    { new: true }
  ).lean();
  if (!claimed) throw notOpen(await BillOccurrence.findById(occId).lean());

  let expense;
  try {
    const userNote = String(input.note || '').trim();
    expense = await createExpense({
      restaurantId,
      actor: { id: actor.id, name: actor.name || '', role },
      body: {
        type: 'expense',
        amount,
        category: bill.expenseCategoryId,
        paymentMode: mode,
        ...(mode === 'cash' ? { cashSource } : {}),
        paidTo: bill.paidTo || '',
        occurredAt: paidOnInstant(input.paidOn, todayYmd, timeZone, now()),
        notes: `${bill.name} — ${monthLabel(occ.periodKey)} (bill reminder)${userNote ? ` — ${userNote}` : ''}`,
        receiptUrl: input.receiptUrl || '',
        billOccurrenceId: occ._id,
      },
      approvalOverride: via === 'chain' && canManage ? 'approved' : null,
    });
  } catch (err) {
    // The throw may have come AFTER the Expense was written (a lost reply).
    // Rolling the claim back then would leave money recorded against an
    // unpaid bill — so if this payment's Expense exists, keep the claim and
    // link it below instead.
    const made = await expenseOfClaim(occ._id, restaurantId, at).catch(() => null);
    if (!made) {
      await BillOccurrence.updateOne(
        { _id: occId, status: 'paid', 'paid.expenseId': null },
        { $set: { status: 'open' }, $unset: { paid: '' } }
      ).catch((e) => console.error('[bills] claim rollback failed:', e.message));
      throw err;
    }
    console.error('[bills] expense create threw after writing; linking it:', err.message);
    expense = made;
  }

  const occurrence = await BillOccurrence.findOneAndUpdate(
    { _id: occId, status: 'paid', 'paid.expenseId': null },
    {
      $set: { 'paid.expenseId': expense._id },
      $push: { history: { at, byName: actor.name || '', action: 'paid', from: 'open', to: 'paid' } },
    },
    { new: true }
  );
  await resolveReminders(io, restaurantId, occ._id);
  return { occurrence, expense };
}

/**
 * Undo a payment: void the linked Expense (the same void the Expenses page
 * uses), then reopen the occurrence.
 */
export async function markUnpaid({ occId, restaurantId, actor = {} }) {
  if (!mongoose.Types.ObjectId.isValid(String(occId))) throw httpError(404, 'Bill occurrence not found');
  const occ = await BillOccurrence.findOne({ _id: occId, restaurantId }).lean();
  if (!occ) throw httpError(404, 'Bill occurrence not found');
  if (occ.status !== 'paid') throw httpError(409, 'Only a paid bill can be marked unpaid');
  // expenseId null = a payment still being recorded (or one whose claim is
  // about to roll back) — or an orphan whose link write was lost, which the
  // Expense side still names (expenseOfClaim).
  const linked = occ.paid?.expenseId || null;
  const expenseId = linked || (await expenseOfClaim(occ._id, restaurantId, occ.paid?.at))?._id;
  if (!expenseId) throw httpError(409, 'This payment is still being recorded — try again in a moment');

  try {
    await voidExpenseRecord(restaurantId, expenseId, { id: actor.id, name: actor.name || '' }, 'Bill marked unpaid');
  } catch (err) {
    // Already voided (e.g. an earlier attempt voided it, then the reopen below
    // failed): the void has happened, so carry on and reopen.
    const alreadyVoided = err?.status === 404
      && await Expense.exists({ _id: expenseId, restaurantId, 'voided.isVoided': true });
    if (!alreadyVoided) {
      if (err?.isExpenseVoidRefusal) throw httpError(err.status, err.message);
      throw err;
    }
  }

  const reopened = await BillOccurrence.findOneAndUpdate(
    { _id: occId, restaurantId, status: 'paid', 'paid.expenseId': linked },
    {
      $set: { status: 'open' },
      $unset: { paid: '' },
      $push: { history: { at: new Date(), byName: actor.name || '', action: 'unpaid', from: 'paid', to: 'open' } },
    },
    { new: true }
  );
  // Lost to the void hook (reopenForExpense) — it is open either way.
  return reopened || BillOccurrence.findById(occId);
}

/** Skip one open occurrence (e.g. no bill this month). Stops its reminders. */
export async function skipOccurrence({ occId, restaurantId, actor = {}, io = null }) {
  if (!mongoose.Types.ObjectId.isValid(String(occId))) throw httpError(404, 'Bill occurrence not found');
  const at = new Date();
  const updated = await BillOccurrence.findOneAndUpdate(
    { _id: occId, restaurantId, status: 'open' },
    {
      $set: { status: 'skipped', skipped: { at, byName: actor.name || '' } },
      $push: { history: { at, byName: actor.name || '', action: 'skipped', from: 'open', to: 'skipped' } },
    },
    { new: true }
  );
  if (!updated) {
    const occ = await BillOccurrence.findOne({ _id: occId, restaurantId }).lean();
    if (!occ) throw httpError(404, 'Bill occurrence not found');
    throw notOpen(occ);
  }
  await resolveReminders(io, restaurantId, updated._id);
  return updated;
}

/**
 * The linked Expense was voided or rejected: put its occurrence back to open
 * so reminders resume. Called from the Expenses void, the outlet reject and the
 * chain reject. NEVER throws into the caller — that request already succeeded.
 */
export async function reopenForExpense(expenseId) {
  try {
    if (!expenseId || !mongoose.Types.ObjectId.isValid(String(expenseId))) return;
    // The expense names its occurrence (indexed); the occurrence must still
    // point at THIS expense — a later re-payment has its own.
    // An orphan (link write lost, paid.expenseId null) also matches — but only
    // if it was claimed no later than this expense was made, so voiding an OLD
    // expense never reopens a newer payment that is still being recorded.
    const exp = await Expense.findById(expenseId).select('billOccurrenceId createdAt').lean();
    if (!exp?.billOccurrenceId) return;
    await BillOccurrence.updateOne(
      {
        _id: exp.billOccurrenceId,
        status: 'paid',
        $or: [
          { 'paid.expenseId': exp._id },
          { 'paid.expenseId': null, 'paid.at': { $lte: exp.createdAt } },
        ],
      },
      {
        $set: { status: 'open' },
        $unset: { paid: '' },
        $push: { history: { at: new Date(), byName: 'system', action: 'reopened', from: 'paid', to: 'open' } },
      }
    );
  } catch (err) {
    console.error('[bills] reopen for expense failed:', err.message);
  }
}
