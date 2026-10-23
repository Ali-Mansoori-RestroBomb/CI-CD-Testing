// Occurrence generation, template propagation, edits and calendar reads for
// recurring utility bills. Marking paid lives elsewhere; this never touches money.
import UtilityBill from '../../models/UtilityBill.js';
import BillOccurrence from '../../models/BillOccurrence.js';
import Expense from '../../models/Expense.js';
import Restaurant from '../../models/Restaurant.js';
import { fallsInPeriod, dueDateFor, periodsAround, displayState, localNow } from './billSchedule.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The day a bill starts: its `startsOn`, else its createdAt in the outlet's timezone. */
async function startsOnOf(bill, tzOf) {
  if (bill.startsOn) return bill.startsOn;
  if (!bill.createdAt) return null;
  return localNow(await tzOf(), new Date(bill.createdAt)).ymd;
}

/** Upsert the occurrences for this/next period of every live bill. Returns the
 *  number inserted. $setOnInsert keeps edits and paid state untouched. A due
 *  date before the bill's start day is never generated (see UtilityBill.startsOn). */
export async function ensureOccurrences(restaurantId, todayYmd) {
  const bills = await UtilityBill.find({ restaurantId, archived: false }).lean();
  const periods = periodsAround(todayYmd);
  let tz;
  const tzOf = async () => {
    if (tz === undefined) {
      const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
      tz = r?.settings?.timezone || 'Asia/Kolkata';
    }
    return tz;
  };
  let inserted = 0;
  for (const bill of bills) {
    const startsOn = await startsOnOf(bill, tzOf);
    for (const periodKey of periods) {
      if (!fallsInPeriod(bill, periodKey)) continue;
      const dueDate = dueDateFor(bill.dueDay, periodKey);
      if (startsOn && dueDate < startsOn) continue;
      try {
        const r = await BillOccurrence.updateOne(
          { billId: bill._id, periodKey },
          {
            $setOnInsert: {
              restaurantId,
              dueDate,
              amount: bill.usualAmount ?? null,
            },
          },
          { upsert: true }
        );
        if (r.upsertedCount) inserted += 1;
      } catch (err) {
        if (err?.code !== 11000) throw err; // lost a race to a concurrent run: fine
      }
    }
  }
  return inserted;
}

/** Push a template edit into the bill's open occurrences, sparing owner edits. */
export async function applyTemplateChange(bill) {
  const open = await BillOccurrence.find({ billId: bill._id, status: 'open' }).select('periodKey editedDueDate editedAmount').lean();
  for (const occ of open) {
    const $set = {};
    if (!occ.editedDueDate) $set.dueDate = dueDateFor(bill.dueDay, occ.periodKey);
    if (!occ.editedAmount) $set.amount = bill.usualAmount ?? null;
    if (!Object.keys($set).length) continue;
    await BillOccurrence.updateOne({ _id: occ._id, status: 'open' }, { $set });
  }
}

/** Owner edit of one open occurrence's amount and/or due date. */
export async function editOccurrence(occId, restaurantId, { amount, dueDate } = {}, actor) {
  const occ = await BillOccurrence.findOne({ _id: occId, restaurantId }).lean();
  if (!occ) throw httpError(404, 'Bill occurrence not found');
  if (occ.status !== 'open') throw httpError(409, 'Only an open bill can be edited');

  const $set = {};
  const changes = [];
  if (amount !== undefined) {
    if (amount !== null && !(Number(amount) > 0)) throw httpError(400, 'Amount must be greater than 0');
    const next = amount === null ? null : Number(amount);
    $set.amount = next; $set.editedAmount = true;
    changes.push({ from: `amount:${occ.amount ?? ''}`, to: `amount:${next ?? ''}` });
  }
  if (dueDate !== undefined) {
    if (typeof dueDate !== 'string' || !YMD_RE.test(dueDate) || dueDate.slice(0, 7) !== occ.periodKey
      || Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))
      || new Date(`${dueDate}T00:00:00Z`).toISOString().slice(0, 10) !== dueDate) {
      throw httpError(400, `Due date must be a valid date within ${occ.periodKey}`);
    }
    $set.dueDate = dueDate; $set.editedDueDate = true;
    changes.push({ from: `dueDate:${occ.dueDate}`, to: `dueDate:${dueDate}` });
  }
  if (!changes.length) throw httpError(400, 'Nothing to change');

  const entry = {
    at: new Date(), byName: actor?.name || '', action: 'edit',
    from: changes.map((c) => c.from).join(', '), to: changes.map((c) => c.to).join(', '),
  };
  const updated = await BillOccurrence.findOneAndUpdate(
    { _id: occId, restaurantId, status: 'open' },
    { $set, $push: { history: entry } },
    { new: true }
  );
  if (!updated) throw httpError(409, 'Only an open bill can be edited');
  return updated;
}

/** Occurrences for the given outlets between two period keys (inclusive), with
 *  bill details and, for paid rows, the linked expense's current figures. */
export async function listCalendar(restaurantIds, fromPeriod, toPeriod, todayYmd) {
  const occs = await BillOccurrence.find({
    restaurantId: { $in: restaurantIds },
    periodKey: { $gte: fromPeriod, $lte: toPeriod },
  }).lean();
  if (!occs.length) return [];

  const bills = await UtilityBill.find({ _id: { $in: [...new Set(occs.map((o) => String(o.billId)))] } }).lean();
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const expIds = occs.map((o) => o.paid?.expenseId).filter(Boolean);
  const exps = expIds.length
    ? await Expense.find({ _id: { $in: expIds } }).select('amount paymentMode approval.status').lean()
    : [];
  const expById = new Map(exps.map((e) => [String(e._id), e]));

  const rows = occs.map((occ) => {
    const bill = billById.get(String(occ.billId)) || {};
    const row = {
      ...occ,
      billName: bill.name, kind: bill.kind, paidTo: bill.paidTo, accountRef: bill.accountRef,
      state: displayState(occ, todayYmd),
    };
    if (occ.status === 'paid' && occ.paid) {
      const exp = occ.paid.expenseId ? expById.get(String(occ.paid.expenseId)) : null;
      if (exp) {
        row.paid = { ...occ.paid, amount: exp.amount, mode: exp.paymentMode };
        row.expenseApproval = exp.approval?.status;
      }
    }
    return row;
  });
  rows.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  return rows;
}

/** Open bills that are overdue or due within 3 days; overdue first, then by date.
 *  An archived bill never nags: its occurrences are left out. */
export async function attentionList(restaurantIds, todayYmd) {
  const occs = await BillOccurrence.find({ restaurantId: { $in: restaurantIds }, status: 'open' }).lean();
  const bills = await UtilityBill.find({ _id: { $in: [...new Set(occs.map((o) => String(o.billId)))] }, archived: { $ne: true } }).lean();
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  return occs
    .filter((occ) => billById.has(String(occ.billId)))
    .map((occ) => {
      const bill = billById.get(String(occ.billId));
      return {
        ...occ, billName: bill.name, kind: bill.kind, paidTo: bill.paidTo, accountRef: bill.accountRef,
        state: displayState(occ, todayYmd),
      };
    })
    .filter((r) => r.state === 'overdue' || r.state === 'due_soon')
    .sort((a, b) => {
      if (a.state !== b.state) return a.state === 'overdue' ? -1 : 1;
      return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0;
    });
}

/**
 * "Still unpaid from earlier months": open occurrences of live (non-archived)
 * bills due before the first day of `periodKey`, oldest first. The month
 * switcher only shows this month and next, so without this an old overdue
 * bill (and the push that links to it) would have nowhere to be found.
 */
export async function earlierOpenList(restaurantIds, periodKey, todayYmd) {
  const occs = await BillOccurrence.find({
    restaurantId: { $in: restaurantIds }, status: 'open', dueDate: { $lt: `${periodKey}-01` },
  }).sort({ dueDate: 1 }).lean();
  if (!occs.length) return [];
  const bills = await UtilityBill.find({ _id: { $in: [...new Set(occs.map((o) => String(o.billId)))] }, archived: { $ne: true } }).lean();
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  return occs
    .filter((occ) => billById.has(String(occ.billId)))
    .map((occ) => {
      const bill = billById.get(String(occ.billId));
      return {
        ...occ, billName: bill.name, kind: bill.kind, paidTo: bill.paidTo, accountRef: bill.accountRef,
        state: displayState(occ, todayYmd),
      };
    });
}
