// Chain console Utility Bills: every branch's recurring bills on one calendar,
// and paying / managing them from head office. The rules are the outlet's own
// (services/bills/*); this file adds the chain's branch checks, the chain
// actor, and an audit row per write.
//
// Who may do what is decided twice, on purpose:
//  - enforceGroupPermissions (the `bills` chain module) gates the route —
//    bare `bills` is Full; `bills:view` reads, `bills:pay` pays and edits a
//    month, `bills:manage` adds the template / skip / unpay writes;
//  - here, every write re-checks the branch: it must be a branch of the
//    caller's group with `access: 'full'` (403 otherwise, same checks and
//    wording as actGroupApproval), and have `flags.utilityBills` on (404).
// The link checks run BEFORE the flag check, so a caller pointed at another
// chain's branch learns nothing about whether that store uses bills.
import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import UtilityBill from '../models/UtilityBill.js';
import BillOccurrence from '../models/BillOccurrence.js';
import { businessToday, periodsAround } from '../services/bills/billSchedule.js';
import {
  ensureOccurrences, editOccurrence, listCalendar, attentionList, earlierOpenList,
} from '../services/bills/billOccurrence.service.js';
import { markPaid, markUnpaid, skipOccurrence } from '../services/bills/billPay.service.js';
import {
  createTemplate, updateTemplate, archiveTemplate, validAmount, MAX_AMOUNT,
} from '../services/bills/billTemplate.service.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import { isChainOwner } from '../middleware/groupPermissions.middleware.js';
import { canAccessGroupPath } from '../config/groupModules.js';

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const httpError = (status, message) => Object.assign(new Error(message), { status });

function fail(err, res, next) {
  if (err?.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId).select('branches').lean();
}

/** The branch's BUSINESS date today (its timezone + settings.businessDayStart). */
const todayIn = (r) => businessToday(r);
const tzOf = (r) => r?.settings?.timezone || 'Asia/Kolkata';

/**
 * Who is acting, in the shape the bills services take. The name carries the
 * title the way actGroupApproval's approval.byName does ("Asha (COO)"), and
 * the role is always 'chain' — the outlet's records say the payment came from
 * head office, never that the outlet owner made it.
 */
async function chainActor(req) {
  const a = await resolveActor(req);
  return {
    id: a.id ?? req.user.groupMemberId ?? req.user.id,
    name: a.title ? `${a.name} (${a.title})` : a.name,
    role: 'chain',
  };
}

/**
 * The power a write needs, re-asked here of canAccessGroupPath against a
 * CANONICAL path built from the validated params — never req.originalUrl. The
 * route gate already ran on the raw URL; this second check means a URL that
 * routes to a handler while spelling its path differently (a trailing slash,
 * say) is still judged as the action it actually performs.
 */
const managePath = (rid) => `/group/bills/${rid}/templates`;
const payPath = (rid, id) => `/group/bills/${rid}/occurrences/${id}/pay`;
const canManageBills = (req, rid) =>
  isChainOwner(req.user) || canAccessGroupPath(req.user.groupPerms, managePath(rid), 'POST');
const canPayBills = (req, rid, id) =>
  isChainOwner(req.user) || canAccessGroupPath(req.user.groupPerms, payPath(rid, id), 'POST');

/**
 * The branch a write targets, or a thrown 403/404. Returns its ObjectId and
 * today's date in its own timezone. `power` is 'manage' or 'pay'.
 */
async function writableBranch(req, power) {
  const ridParam = String(req.params.rid);
  const allowed = power === 'pay' ? canPayBills(req, ridParam, String(req.params.id)) : canManageBills(req, ridParam);
  if (!allowed) throw httpError(403, 'You do not have access to do this.');
  const group = await loadGroup(req);
  if (!group) throw httpError(404, 'Group not found');
  const rid = String(req.params.rid);
  const link = (group.branches || []).find((b) => String(b.restaurantId) === rid);
  if (!link) throw httpError(403, 'Not a branch of your group.');
  if (link.access !== 'full') throw httpError(403, 'This branch is view-only for your group account.');
  const r = await Restaurant.findById(rid).select('flags.utilityBills settings.timezone settings.businessDayStart').lean();
  if (!r?.flags?.utilityBills) throw httpError(404, 'Not found');
  return { rid: r._id, todayYmd: todayIn(r), timeZone: tzOf(r) };
}

/**
 * The group's branches that use bills, optionally narrowed to one `rid`.
 * A `rid` outside the group yields no branches (an empty calendar), never a
 * read of another chain's store.
 */
async function readableBranches(req) {
  const group = await loadGroup(req);
  if (!group) throw httpError(404, 'Group not found');
  let links = group.branches || [];
  if (req.query.rid !== undefined) {
    const rid = String(req.query.rid);
    if (!mongoose.isValidObjectId(rid)) throw httpError(400, 'Invalid branch');
    links = links.filter((l) => String(l.restaurantId) === rid);
  }
  if (!links.length) return [];
  const accessById = new Map(links.map((l) => [String(l.restaurantId), l.access]));
  const restos = await Restaurant.find({
    _id: { $in: links.map((l) => l.restaurantId) }, 'flags.utilityBills': true,
  }).select('name settings.timezone settings.businessDayStart').lean();
  return restos.map((r) => ({
    rid: r._id, name: r.name, access: accessById.get(String(r._id)) || 'view', todayYmd: todayIn(r),
  }));
}

/**
 * Write the chain audit row for a write that has ALREADY committed. Best-effort:
 * `build` (which may read, e.g. occLabel) and `record` run in a try/catch, so a
 * failure here is logged and never turns a committed payment into a 500 that
 * invites a retry.
 */
async function auditAfter(req, build) {
  try {
    await record(req, await build());
  } catch (err) {
    console.error('[bills] chain audit failed after a committed write:', err?.message);
  }
}

const byDueDate = (a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0);

/** "Electricity — 2026-10", for the audit row's target label. */
async function occLabel(occ) {
  if (!occ) return 'Bill';
  const bill = await UtilityBill.findById(occ.billId).select('name').lean();
  return `${bill?.name || 'Bill'} — ${occ.periodKey}`;
}

/**
 * GET /group/bills?from=YYYY-MM&to=YYYY-MM&rid=
 * → { occurrences, bills, branches, earlierOpen }. Each row carries
 * `restaurantId` and `branchName`. Each branch is read with its OWN today
 * (timezone), and with no from/to its own current and next month.
 * `earlierOpen` = each branch's still-open bills due before ITS current month.
 */
export async function listGroupBills(req, res, next) {
  try {
    const { from, to } = req.query;
    if ((from !== undefined || to !== undefined)
      && (!PERIOD_RE.test(String(from)) || !PERIOD_RE.test(String(to)) || from > to)) {
      throw httpError(400, 'from and to must be months (YYYY-MM), from not after to');
    }
    const branches = await readableBranches(req);
    const perBranch = await Promise.all(branches.map(async (b) => {
      const [defFrom, defTo] = periodsAround(b.todayYmd);
      await ensureOccurrences(b.rid, b.todayYmd);
      const [rows, earlier] = await Promise.all([
        listCalendar([b.rid], from ?? defFrom, to ?? defTo, b.todayYmd),
        earlierOpenList([b.rid], defFrom, b.todayYmd),
      ]);
      return {
        rows: rows.map((r) => ({ ...r, branchName: b.name })),
        earlier: earlier.map((r) => ({ ...r, branchName: b.name })),
      };
    }));
    const nameById = new Map(branches.map((b) => [String(b.rid), b.name]));
    const bills = branches.length
      ? await UtilityBill.find({ restaurantId: { $in: branches.map((b) => b.rid) }, archived: false })
        .sort({ name: 1 }).lean()
      : [];
    res.json({
      occurrences: perBranch.flatMap((p) => p.rows).sort(byDueDate),
      earlierOpen: perBranch.flatMap((p) => p.earlier).sort(byDueDate),
      bills: bills.map((b) => ({ ...b, branchName: nameById.get(String(b.restaurantId)) || '' })),
      branches: branches.map((b) => ({
        restaurantId: String(b.rid), name: b.name, access: b.access, todayYmd: b.todayYmd,
      })),
    });
  } catch (err) { fail(err, res, next); }
}

/** GET /group/bills/attention → { rows } (each with branchName, access and its branch's todayYmd) — overdue first, then by due date, across branches. */
export async function groupBillsAttention(req, res, next) {
  try {
    const branches = await readableBranches(req);
    const perBranch = await Promise.all(branches.map(async (b) => {
      await ensureOccurrences(b.rid, b.todayYmd);
      const rows = await attentionList([b.rid], b.todayYmd);
      // todayYmd is the BRANCH's own today (its timezone) — the pay form's default date.
      // access ('full' | 'view') lets the popup hide Mark paid on a view-only branch.
      return rows.map((r) => ({ ...r, branchName: b.name, todayYmd: b.todayYmd, access: b.access }));
    }));
    const rows = perBranch.flat().sort((a, b) => {
      if (a.state !== b.state) return a.state === 'overdue' ? -1 : 1;
      return byDueDate(a, b);
    });
    res.json({ rows });
  } catch (err) { fail(err, res, next); }
}

/** POST /group/bills/:rid/templates (manage power: chain owner, bare `bills`, or `bills:manage`) */
export async function createGroupBillTemplate(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'manage');
    const bill = await createTemplate(rid, req.body || {}, await chainActor(req));
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.template_created',
      target: { type: 'bill', id: bill._id, label: bill.name }, amount: bill.usualAmount ?? null, restaurantId: rid,
    }));
    res.status(201).json({ bill });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /group/bills/:rid/templates/:tid (manage power: chain owner, bare `bills`, or `bills:manage`) */
export async function updateGroupBillTemplate(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'manage');
    const bill = await updateTemplate(rid, req.params.tid, req.body || {}, await chainActor(req));
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.template_updated',
      target: { type: 'bill', id: bill._id, label: bill.name }, amount: bill.usualAmount ?? null, restaurantId: rid,
    }));
    res.json({ bill });
  } catch (err) { fail(err, res, next); }
}

/** POST /group/bills/:rid/templates/:tid/archive (manage power: chain owner, bare `bills`, or `bills:manage`) */
export async function archiveGroupBillTemplate(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'manage');
    const { bill, skipped } = await archiveTemplate(rid, req.params.tid, await chainActor(req), req.app.get('io'));
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.template_archived',
      target: { type: 'bill', id: bill._id, label: bill.name }, restaurantId: rid,
    }));
    res.json({ bill, skipped });
  } catch (err) { fail(err, res, next); }
}

/** PATCH /group/bills/:rid/occurrences/:id (pay power: chain owner, bare `bills`, or `bills:pay`) — this month's amount and/or due date. */
export async function patchGroupBillOccurrence(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'pay');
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
    const occurrence = await editOccurrence(req.params.id, rid, input, await chainActor(req));
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.occurrence_edited',
      target: { type: 'bill_occurrence', id: occurrence._id, label: await occLabel(occurrence) },
      amount: occurrence.amount ?? null, restaurantId: rid,
    }));
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/**
 * POST /group/bills/:rid/occurrences/:id/pay — records exactly one Expense.
 *
 * Never cash (the service refuses it on `via: 'chain'`). Approved straight
 * away for a chain owner or a member who could manage this branch's bills
 * (bare `bills`, or `bills:manage`) — asked of canAccessGroupPath, the same
 * helper the route gate uses, so the approval rule and the permission rule
 * cannot disagree. A `bills:view` + `bills:pay` holder follows the outlet's
 * threshold rule.
 */
export async function payGroupBillOccurrence(req, res, next) {
  try {
    const { rid, todayYmd, timeZone } = await writableBranch(req, 'pay');
    const canManage = canManageBills(req, rid);
    const b = req.body || {};
    const result = await markPaid({
      occId: req.params.id,
      restaurantId: rid,
      actor: await chainActor(req),
      via: 'chain',
      canManage,
      input: {
        amount: b.amount, paidOn: b.paidOn, mode: b.mode,
        receiptUrl: b.receiptUrl, note: b.note,
      },
      todayYmd,
      timeZone,
      io: req.app.get('io'),
    });
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.paid',
      target: { type: 'bill_occurrence', id: result.occurrence?._id || null, label: await occLabel(result.occurrence) },
      amount: result.expense?.amount ?? null, restaurantId: rid,
    }));
    res.json(result);
  } catch (err) { fail(err, res, next); }
}

/** POST /group/bills/:rid/occurrences/:id/unpay (manage power: chain owner, bare `bills`, or `bills:manage`) — voids the linked Expense. */
export async function unpayGroupBillOccurrence(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'manage');
    const before = mongoose.isValidObjectId(String(req.params.id))
      ? await BillOccurrence.findOne({ _id: req.params.id, restaurantId: rid }).select('paid.amount').lean()
      : null;
    const occurrence = await markUnpaid({ occId: req.params.id, restaurantId: rid, actor: await chainActor(req) });
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.unpaid',
      target: { type: 'bill_occurrence', id: occurrence?._id || null, label: await occLabel(occurrence) },
      amount: before?.paid?.amount ?? null, restaurantId: rid,
    }));
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}

/** POST /group/bills/:rid/occurrences/:id/skip (manage power: chain owner, bare `bills`, or `bills:manage`) */
export async function skipGroupBillOccurrence(req, res, next) {
  try {
    const { rid } = await writableBranch(req, 'manage');
    const occurrence = await skipOccurrence({
      occId: req.params.id, restaurantId: rid, actor: await chainActor(req), io: req.app.get('io'),
    });
    await auditAfter(req, async () => ({
      groupId: req.user.groupId, action: 'bills.skipped',
      target: { type: 'bill_occurrence', id: occurrence._id, label: await occLabel(occurrence) },
      restaurantId: rid,
    }));
    res.json({ occurrence });
  } catch (err) { fail(err, res, next); }
}
