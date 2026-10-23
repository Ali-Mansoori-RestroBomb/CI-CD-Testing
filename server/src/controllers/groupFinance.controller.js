import RestaurantGroup from '../models/RestaurantGroup.js';
import { forEachBranch } from '../services/groupFanout.js';
import { buildPnlReport } from '../services/pnl.service.js';
import { buildGstReportData } from '../services/gstReport.service.js';
import { computeCashFlow } from '../utils/cashFlow.js';
import { resolveBranchWindow } from '../utils/branchWindow.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import ChainTarget from '../models/ChainTarget.js';
import { daysInRange, resolveTargets, targetsForRow, combinedTargets } from '../services/chainTarget.service.js';
import { releaseBill, applyOutletAdvances } from '../services/supplierCredit/supplierCredit.service.js';
import { isSupplierCredit } from '../services/supplierCredit/flag.js';
import { reopenForExpense } from '../services/bills/billPay.service.js';
import { headOfficeSupplierOut } from '../services/supplierCredit/supplierCashOut.js';
import { getEnvelope } from '../services/cashEnvelope/envelope.service.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const marginPct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);

/**
 * One branch's P&L line, as the chain screen reads it.
 *
 * Extracted from buildPnlData so it can be tested without a database, and
 * because `labour`, `operating` and `grossMarginPct` were being accumulated
 * into the chain total while never reaching the branch row — leaving three
 * targetable metrics with no per-branch actual to compare against.
 *
 * Additive only: every key the Finance screen already reads keeps its meaning.
 */
export function branchPnlRow(row, current) {
  const c = current;
  const live = !row.error && !!c;
  const revenue = c?.netSales || 0;
  return {
    restaurantId: row.restaurantId,
    name: row.name,
    access: row.access,
    live,
    revenue: r2(revenue),
    cogs: r2(c?.cogs),
    grossProfit: r2(c?.grossProfit),
    labour: r2(c?.labour),
    operating: r2(c?.operating),
    netProfit: r2(c?.netProfit),
    grossMarginPct: marginPct(c?.grossProfit, revenue),
    netMarginPct: marginPct(c?.netProfit, revenue),
    foodCostPct: marginPct(c?.cogs, revenue),
  };
}

/**
 * Hang the chain's targets off a P&L payload.
 *
 * Separated from the query so it can be tested without a database, and pure
 * apart from writing onto the payload it is handed.
 *
 * `from`/`to` are the RESOLVED range — the same values the report was actually
 * computed over — not `payload.range`, which keeps the caller's nulls so the
 * screen can tell "today" from an explicit single-day pick.
 */
export function attachTargets(payload, targetRows, from, to) {
  const days = daysInRange(from, to);
  for (const b of payload.branches) {
    // A branch that failed to compute gets nothing: a variance against a
    // missing number is worse than a blank.
    if (!b.live) continue;
    b.targets = targetsForRow(b, resolveTargets(targetRows, b.restaurantId), days);
  }
  const liveBlocks = payload.branches.filter((b) => b.live).map((b) => b.targets || {});
  payload.combined.targets = combinedTargets(liveBlocks, payload.combined);
  return payload;
}

export async function buildPnlData(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const f = from || today, t = to || from || today;
  const rows = await forEachBranch(group, async (rst) => {
    const rep = await buildPnlReport(rst._id, f, t);
    return rep.current;
  });
  const combined = { revenue: 0, cogs: 0, grossProfit: 0, labour: 0, operating: 0, netProfit: 0 };
  const branches = rows.map((row) => {
    const c = row.value;
    const revenue = c?.netSales || 0;
    if (c) { combined.revenue += revenue; combined.cogs += c.cogs || 0; combined.grossProfit += c.grossProfit || 0; combined.labour += c.labour || 0; combined.operating += c.operating || 0; combined.netProfit += c.netProfit || 0; }
    return branchPnlRow(row, c);
  });
  for (const k of Object.keys(combined)) combined[k] = r2(combined[k]);
  combined.grossMarginPct = marginPct(combined.grossProfit, combined.revenue);
  combined.netMarginPct = marginPct(combined.netProfit, combined.revenue);
  combined.foodCostPct = marginPct(combined.cogs, combined.revenue);
  // One query for the whole group, resolved in memory. Deliberately NOT a
  // forEachBranch fan-out: targets all live on one collection keyed by group,
  // so fanning out would be N queries for data a single find already has.
  const targetRows = await ChainTarget.find({ groupId: group._id }).lean();
  return attachTargets({ range: { from, to }, combined, branches }, targetRows, f, t);
}

export async function getGroupPnl(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json(await buildPnlData(group, { from: req.query.from, to: req.query.to }));
  } catch (err) { next(err); }
}

export async function buildGstData(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const f = from || today, t = to || from || today;
  const rows = await forEachBranch(group, async (rst) => {
    const rep = await buildGstReportData(rst._id, f, t);
    return rep.directSales.total;
  });
  const combined = { taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 };
  const branches = rows.map((row) => {
    const c = row.value;
    const live = !row.error && !!c;
    if (c) { combined.taxable += c.taxable || 0; combined.cgst += c.cgst || 0; combined.sgst += c.sgst || 0; combined.totalTax += c.totalTax || 0; combined.grandTotal += c.grandTotal || 0; }
    return { restaurantId: row.restaurantId, name: row.name, access: row.access, gstin: row.gstin, live, taxable: r2(c?.taxable), cgst: r2(c?.cgst), sgst: r2(c?.sgst), totalTax: r2(c?.totalTax), grandTotal: r2(c?.grandTotal) };
  });
  for (const k of Object.keys(combined)) combined[k] = r2(combined[k]);
  return { range: { from, to }, combined, branches };
}

export async function getGroupGst(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json(await buildGstData(group, { from: req.query.from, to: req.query.to }));
  } catch (err) { next(err); }
}

export async function buildCashData(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;

  // Head-office window: defaults BOTH ends to today (Asia/Kolkata) when omitted — the
  // same "today" default resolveBranchWindow applies per branch — so the client's
  // default call (no from/to) doesn't compare a today-scoped branch total against an
  // all-time head-office figure. dateRangeInTZ also validates the format (throws a 400
  // RangeError for anything that isn't YYYY-MM-DD) BEFORE any branch is queried, so a
  // malformed date 400s the whole request the same way for head office and branches
  // alike — never an Invalid Date silently reaching headOfficeSupplierOut's $match.
  const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const hoStart = dateRangeInTZ(from || todayYmd, 'Asia/Kolkata').start;
  const hoEnd = dateRangeInTZ(to || todayYmd, 'Asia/Kolkata').end;

  const rows = await forEachBranch(group, async (r) => {
    const { start, end } = resolveBranchWindow(r, from, to);
    const flow = await computeCashFlow(r._id, { start, end });
    // Only call into the envelope service when this branch actually has both
    // flags on (the same pair envelope.service's own isEnabled() requires) —
    // calling it for a flag-off branch would waste a query and, per the
    // service's own gate, always come back enabled: false anyway.
    let envelopeBalance = null;
    if (r.flags?.cashEnvelope && r.flags?.dailyReportBankOut) {
      const env = await getEnvelope(r._id);
      envelopeBalance = env.started ? env.balance : null;
    }
    return { ...flow, envelopeBalance };
  });
  const combined = { cashSales: 0, cashOutExpense: 0, cashOutWithdrawal: 0, cashInDeposit: 0, cashOutSupplier: 0, netCash: 0 };
  let envelopeSum = 0;
  let anyEnvelope = false;
  const branches = rows.map((row) => {
    const c = row.value;
    const live = !row.error && !!c;
    if (c) {
      combined.cashSales += c.cashSales || 0;
      combined.cashOutExpense += c.cashOutExpense || 0;
      combined.cashOutWithdrawal += c.cashOutWithdrawal || 0;
      combined.cashInDeposit += c.cashInDeposit || 0;
      combined.cashOutSupplier += c.cashOutSupplier || 0;
    }
    const envelopeBalance = (live && c?.envelopeBalance != null) ? r2(c.envelopeBalance) : null;
    if (envelopeBalance != null) { anyEnvelope = true; envelopeSum += envelopeBalance; }
    return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, cashSales: r2(c?.cashSales), cashOutExpense: r2(c?.cashOutExpense), cashOutWithdrawal: r2(c?.cashOutWithdrawal), cashInDeposit: r2(c?.cashInDeposit), cashOutSupplier: r2(c?.cashOutSupplier), netCash: r2(c?.netCash), envelopeBalance };
  });
  for (const k of Object.keys(combined)) combined[k] = r2(combined[k]);
  combined.netCash = r2(combined.cashSales + combined.cashInDeposit - combined.cashOutExpense - combined.cashOutWithdrawal - combined.cashOutSupplier);
  // Sum of non-null branch envelope balances, or null when every branch is null
  // (flag off everywhere, or on but never started) — same "present vs. not"
  // shape the client uses to decide whether to show the column at all.
  combined.envelopeBalance = anyEnvelope ? r2(envelopeSum) : null;

  // Head-office supplier payments (groupId-scoped) are not part of any branch's netCash.
  const headOffice = await headOfficeSupplierOut(group._id, { from: hoStart, to: hoEnd });
  return { range: { from, to }, combined, branches, headOffice };
}

export async function getGroupCash(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json(await buildCashData(group, { from: req.query.from, to: req.query.to }));
  } catch (err) { next(err); }
}

export async function getGroupApprovals(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rows = await forEachBranch(group, async (rst) => {
      const expenses = await Expense.find({
        restaurantId: rst._id,
        'approval.status': 'pending',
        'voided.isVoided': { $ne: true },
      }).sort({ occurredAt: -1 }).lean();
      const categoryIds = [...new Set(expenses.map((e) => e.category).filter(Boolean).map(String))];
      const categories = categoryIds.length
        ? await ExpenseCategory.find({ _id: { $in: categoryIds } }).select('name').lean()
        : [];
      const catById = new Map(categories.map((c) => [String(c._id), c.name]));
      return expenses.map((e) => ({
        id: String(e._id),
        amount: e.amount,
        type: e.type,
        isCredit: e.type === 'expense' && e.paymentMode === 'credit',
        subCategory: e.subCategory || '',
        categoryName: e.category ? (catById.get(String(e.category)) || null) : null,
        paidTo: e.paidTo || '',
        occurredAt: e.occurredAt,
        loggedByName: e.recordedBy?.name || e.spentBy?.name || '',
      }));
    });
    let totalPending = 0;
    const branches = rows.map((row) => {
      const live = !row.error;
      const pending = row.value || [];
      totalPending += pending.length;
      return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, pending };
    });
    res.json({ branches, totalPending });
  } catch (err) { next(err); }
}

export async function actGroupApproval(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.params.rid);
    const expenseId = String(req.params.expenseId);
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
    if (link.access !== 'full') return res.status(403).json({ error: 'This branch is view-only for your group account.' });

    const { action, note } = req.body || {};
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: "action must be 'approve' or 'reject'." });
    }

    const actor = await resolveActor(req);
    // A CONDITIONAL update, not read-then-save. The old shape read the expense,
    // checked it was pending, then saved — so two people hitting Approve and
    // Reject at the same moment both passed the check and both wrote, and the
    // loser's decision silently overwrote the winner's. The audit row made that
    // worse, not better: the timeline would carry an approval that no longer
    // held. `approval.status: 'pending'` in the FILTER means exactly one wins,
    // and the other is told the truth — it is no longer pending.
    //
    // Same first-to-ack pattern the print-job queue already uses.
    const expense = await Expense.findOneAndUpdate(
      {
        _id: expenseId,
        restaurantId: rid,
        'approval.status': 'pending',
        'voided.isVoided': { $ne: true },
      },
      {
        $set: {
          'approval.status': action === 'approve' ? 'approved' : 'rejected',
          'approval.by': req.user.id,
          // Was hardcoded to 'Group owner', which became a lie the moment chain
          // executives existed: every expense a CFO approved was recorded
          // against the owner. Existing rows are left as they are — guessing a
          // name in an audit context is worse than an honest gap.
          'approval.byName': actor.title ? `${actor.name} (${actor.title})` : actor.name,
          'approval.at': new Date(),
          'approval.note': note || '',
        },
      },
      { new: true }
    );
    if (!expense) return res.status(404).json({ error: 'Pending expense not found.' });

    if (action === 'reject' && expense.type === 'expense' && expense.paymentMode === 'credit') {
      try { await releaseBill(String(expense._id)); } catch (e) { console.error('[supplierCredit] release on chain reject failed:', e.message); }
    }
    // A rejected bill-reminder expense puts its bill back to open. Never throws.
    if (action === 'reject') await reopenForExpense(expense._id);
    if (action === 'approve' && expense.type === 'expense' && expense.paymentMode === 'credit' && expense.supplierId
      && await isSupplierCredit(rid)) {
      // The bill just became payable — spend this outlet supplier's open advance on it (best-effort).
      await applyOutletAdvances({ restaurantId: rid, supplierId: String(expense.supplierId) });
    }

    await record(req, {
      groupId: req.user.groupId,
      action: action === 'approve' ? 'finance.approved' : 'finance.rejected',
      target: { type: 'expense', id: expense._id, label: expense.notes || 'Expense' },
      amount: expense.amount,
      restaurantId: expense.restaurantId,
      note: note || '',
    });

    res.json({ ok: true, id: String(expense._id), status: expense.approval.status });
  } catch (err) { next(err); }
}
