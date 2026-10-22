import mongoose from 'mongoose';
import OpsRule from '../models/OpsRule.js';
import OpsCase from '../models/OpsCase.js';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { decideCase, reverseCase } from '../services/opsCases.service.js';
import { todayYmd } from '../services/opsRecurrence.service.js';
import { validateRuleBody, mergeRulePatch, listCasesFor, sendServiceError, parsePeopleQuery, loadPeopleReport, sendPeople } from './opsIncentives.controller.js';

/**
 * Ops incentive rules and cases — the chain console. Writes need the full
 * `operations` permission (enforced by the group gate, config/groupModules.js).
 *
 * Every id from the URL or body is proved against the caller's own group's
 * branch list; anything outside it is "not found", never "forbidden".
 */

/** Chain rules are judged on the product's IST business day. */
const CHAIN_TZ = 'Asia/Kolkata';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  return groupId ? RestaurantGroup.findById(groupId).lean() : null;
}

async function groupActor(req) {
  const m = await GroupMember.findById(req.user?.id).select('name title').lean();
  return { kind: 'group', userId: req.user?.id || null, name: m?.name || m?.title || req.user?.email || 'Head office' };
}

/** The group's branch ids whose incentives flag is on — the only outlets this console may touch. */
async function flaggedBranchIds(group) {
  const ids = (group.branches || []).map((b) => b.restaurantId);
  const rows = await Restaurant.find({ _id: { $in: ids }, 'flags.opsIncentives': true }).select('_id').lean();
  return rows.map((r) => r._id);
}

/** GET /group/operations/rules */
export async function listGroupRules(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json({ rules: await OpsRule.find({ groupId: group._id }).sort({ createdAt: -1 }).lean() });
  } catch (err) { next(err); }
}

/** restaurantIds must be branches of this group that it can WRITE to (not view-only); empty = every branch. */
function branchProblem(group, ids) {
  if (ids === undefined) return null;
  if (!Array.isArray(ids) || ids.some((i) => !mongoose.Types.ObjectId.isValid(i))) return 'Choose valid branches.';
  const links = new Map((group.branches || []).map((b) => [String(b.restaurantId), b]));
  if (!ids.every((i) => links.has(String(i)))) return 'Choose branches of this chain.';
  if (ids.some((i) => links.get(String(i)).access === 'view')) return 'You have read-only access to one of those branches.';
  return null;
}

/** POST /group/operations/rules */
export async function createGroupRule(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const { error, value } = validateRuleBody(req.body);
    if (error) return res.status(400).json({ error });
    const problem = branchProblem(group, req.body?.restaurantIds);
    if (problem) return res.status(400).json({ error: problem });
    const rule = await OpsRule.create({
      ...value,
      groupId: group._id,
      restaurantId: null,
      restaurantIds: [...new Set((req.body?.restaurantIds || []).map(String))],
      activeFrom: todayYmd(CHAIN_TZ),
      isActive: req.body?.isActive === false ? false : true,
      createdBy: await groupActor(req),
    });
    res.status(201).json({ rule });
  } catch (err) { next(err); }
}

/** PATCH /group/operations/rules/:ruleId */
export async function updateGroupRule(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const existing = await OpsRule.findOne({ _id: req.params.ruleId, groupId: group._id }).lean();
    if (!existing) return res.status(404).json({ error: 'Rule not found.' });
    const { error, value } = mergeRulePatch(existing, req.body);
    if (error) return res.status(400).json({ error });
    const set = { ...value, activeFrom: todayYmd(CHAIN_TZ) };
    if (req.body?.restaurantIds !== undefined) {
      const problem = branchProblem(group, req.body.restaurantIds);
      if (problem) return res.status(400).json({ error: problem });
      set.restaurantIds = [...new Set(req.body.restaurantIds.map(String))];
    }
    // Ownership (groupId / restaurantId) is never in the $set: update
    // operators skip the model's exactly-one-owner hook.
    const rule = await OpsRule.findOneAndUpdate(
      { _id: existing._id, groupId: group._id },
      { $set: set },
      { new: true, runValidators: true },
    ).lean();
    res.json({ rule });
  } catch (err) { next(err); }
}

/** GET /group/operations/cases?status=&restaurantId= */
export async function listGroupCases(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = await flaggedBranchIds(group);
    let filter = { $in: ids };
    const only = req.query.restaurantId;
    if (only) {
      if (!mongoose.Types.ObjectId.isValid(only) || !ids.some((i) => String(i) === String(only))) {
        return res.status(404).json({ error: 'Branch not found.' });
      }
      filter = new mongoose.Types.ObjectId(only);
    }
    const out = await listCasesFor(filter, req.query.status, { skipPending: Boolean(only) });
    if (out.error) return res.status(400).json({ error: out.error });
    // The badge counts every branch, whatever single branch the list is narrowed to.
    if (only) out.pendingCount = await OpsCase.countDocuments({ restaurantId: { $in: ids }, status: 'pending' });
    res.json(out);
  } catch (err) { next(err); }
}

/**
 * The case, if it lives in a flagged branch of THIS chain. A view-only branch
 * link refuses the write (403) the same way group task review does.
 */
async function loadChainCase(req) {
  const group = await loadGroup(req);
  if (!group) return { error: [404, 'Group not found'] };
  const c = await OpsCase.findById(req.params.caseId).select('restaurantId').lean();
  const link = c && (group.branches || []).find((b) => String(b.restaurantId) === String(c.restaurantId));
  if (!link) return { error: [404, 'Case not found.'] };
  const flagged = await Restaurant.exists({ _id: c.restaurantId, 'flags.opsIncentives': true });
  if (!flagged) return { error: [404, 'Case not found.'] };
  if (link.access === 'view') return { error: [403, 'You have read-only access to that branch.'] };
  return { group };
}

/** POST /group/operations/cases/:caseId/decide */
export async function decideGroupCase(req, res, next) {
  try {
    const { error } = await loadChainCase(req);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const { action, amount, reason } = req.body || {};
    const done = await decideCase(req.params.caseId, { action, amount, reason, actor: await groupActor(req) });
    res.json({ case: done });
  } catch (err) { sendServiceError(err, res, next); }
}

/** POST /group/operations/cases/:caseId/reverse */
export async function reverseGroupCase(req, res, next) {
  try {
    const { error } = await loadChainCase(req);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const done = await reverseCase(req.params.caseId, { actor: await groupActor(req), reason: req.body?.reason });
    res.json({ case: done });
  } catch (err) { sendServiceError(err, res, next); }
}

/**
 * GET /group/operations/people[.csv]?from&to&restaurantId&staffId&outcome
 * Reads cover every flagged branch, view-only links included - only charging
 * (decide / reverse) is blocked for those.
 */
export const listGroupPeople = (asCsv) => async (req, res, next) => {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const q = parsePeopleQuery(req.query, CHAIN_TZ);
    if (q.error) return res.status(400).json({ error: q.error });
    const ids = await flaggedBranchIds(group);
    let filter = { $in: ids };
    const only = req.query.restaurantId;
    if (only) {
      if (!mongoose.Types.ObjectId.isValid(only) || !ids.some((i) => String(i) === String(only))) {
        return res.status(404).json({ error: 'Branch not found.' });
      }
      filter = new mongoose.Types.ObjectId(only);
    }
    const rests = await Restaurant.find({ _id: { $in: ids } }).select('name').lean();
    const report = await loadPeopleReport(filter, q, new Map(rests.map((r) => [String(r._id), r.name])));
    sendPeople(res, report, asCsv);
  } catch (err) { next(err); }
};
