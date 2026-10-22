import mongoose from 'mongoose';
import OpsRule from '../models/OpsRule.js';
import OpsCase from '../models/OpsCase.js';
import Restaurant from '../models/Restaurant.js';
import { STAFF_ROLES } from '../models/OpsProcess.js';
import { decideCase, reverseCase } from '../services/opsCases.service.js';
import { todayYmd, isValidYmd } from '../services/opsRecurrence.service.js';
import OpsOutcome from '../models/OpsOutcome.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { buildPeopleReport, peopleCsvRows, toCsv } from '../services/opsPeopleReport.service.js';
import { resolveActorName } from '../services/opsActor.service.js';

/**
 * Ops incentive RULES and CASES — the outlet side. The chain console reuses
 * the validation and case helpers below (groupOpsIncentives.controller.js).
 *
 * `applyCase` is deliberately never reachable from here: the only way a case
 * becomes money over HTTP is `decideCase`, which carries the cooOnly and
 * first-decision-wins rules.
 */

const CASE_STATUSES = ['pending', 'applied', 'waived', 'reversed'];
const CONDITION_KINDS = ['missed_streak', 'late_streak', 'done_streak', 'missed_count', 'rate_below', 'rate_at_least'];
const ITEM_KINDS = ['any', 'checklist_line', 'task_standard', 'category'];
const STREAK_KINDS = ['missed_streak', 'late_streak', 'done_streak'];
const RATE_KINDS = ['rate_below', 'rate_at_least'];
/** The evaluator's look-back; a longer window would silently read nothing. */
const MAX_DAYS = 60;

const isInt = (v) => Number.isInteger(v);
const isId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && String(new mongoose.Types.ObjectId(v)) === v.toLowerCase();

/** Map a service error (carries `.status`) to a response; anything else goes to the error handler. */
export function sendServiceError(err, res, next) {
  if ([400, 403, 404, 409].includes(err?.status)) {
    return res.status(err.status).json({
      error: err.message,
      ...(err.decidedBy ? { decidedBy: err.decidedBy } : {}),
      ...(err.caseStatus ? { caseStatus: err.caseStatus } : {}),
    });
  }
  return next(err);
}

/**
 * Validate and normalise a COMPLETE rule body. Returns `{ error }` or `{ value }`.
 * The value holds only the fields a client may set; ownership, activeFrom and
 * createdBy are the caller's to add.
 */
export function validateRuleBody(b = {}) {
  const name = String(b.name ?? '').trim();
  if (!name) return { error: 'Give the rule a name.' };
  if (name.length > 120) return { error: 'The name is too long (120 characters at most).' };
  if (!['penalty', 'incentive'].includes(b.effect)) return { error: "Effect must be 'penalty' or 'incentive'." };
  const amount = Number(b.amount);
  if (!(typeof b.amount === 'number' || (typeof b.amount === 'string' && b.amount.trim() !== '')) || !Number.isFinite(amount) || !(amount > 0)) {
    return { error: 'Amount must be greater than 0.' };
  }
  const mode = b.mode ?? 'escalate';
  if (!['auto', 'escalate'].includes(mode)) return { error: "Mode must be 'auto' or 'escalate'." };

  const c = b.condition || {};
  if (!CONDITION_KINDS.includes(c.kind)) return { error: 'Choose a valid condition.' };
  const condition = { kind: c.kind, n: 0, days: 0, rate: 0 };
  if (STREAK_KINDS.includes(c.kind) || c.kind === 'missed_count') {
    if (!isInt(c.n) || c.n < 1) return { error: 'The count must be a whole number, 1 or more.' };
    condition.n = c.n;
  }
  if (c.kind === 'missed_count' || RATE_KINDS.includes(c.kind)) {
    if (!isInt(c.days) || c.days < 1 || c.days > MAX_DAYS) return { error: `Days must be a whole number from 1 to ${MAX_DAYS}.` };
    condition.days = c.days;
  }
  if (RATE_KINDS.includes(c.kind)) {
    if (typeof c.rate !== 'number' || !Number.isFinite(c.rate) || c.rate < 0 || c.rate > 100) return { error: 'The rate must be a number from 0 to 100.' };
    condition.rate = c.rate;
  }

  const it = b.items || { kind: 'any' };
  if (!ITEM_KINDS.includes(it.kind)) return { error: 'Choose what the rule applies to.' };
  const items = { kind: it.kind, processId: null, lineKey: '', templateId: null, category: '' };
  if (it.kind === 'checklist_line') {
    if (!isId(it.processId) || !String(it.lineKey || '').trim()) return { error: 'Pick the checklist and the line.' };
    items.processId = it.processId;
    items.lineKey = String(it.lineKey).trim();
  } else if (it.kind === 'task_standard') {
    if (!isId(it.templateId)) return { error: 'Pick the task standard.' };
    items.templateId = it.templateId;
  } else if (it.kind === 'category') {
    if (!String(it.category || '').trim()) return { error: 'Name the category.' };
    items.category = String(it.category).trim();
  }

  const roles = b.roles ?? [];
  if (!Array.isArray(roles) || roles.some((r) => !STAFF_ROLES.includes(r))) return { error: 'Choose valid roles.' };

  return { value: { name, effect: b.effect, amount, mode, condition, items, roles: [...new Set(roles)] } };
}

/** The client-settable fields a PATCH may carry. Ownership is never among them. */
const PATCHABLE = ['name', 'effect', 'amount', 'mode', 'condition', 'items', 'roles'];

/**
 * Merge a PATCH body over the stored rule and validate the RESULT, so an edit
 * is held to exactly the standard a create is. `isActive` rides along.
 */
// condition and items are replaced whole when present: clients send the full sub-object.
export function mergeRulePatch(existing, body = {}) {
  const merged = {};
  for (const k of PATCHABLE) merged[k] = body[k] !== undefined ? body[k] : (existing[k] && typeof existing[k] === 'object' && !Array.isArray(existing[k]) ? { ...existing[k] } : existing[k]);
  // Stored ObjectIds back to strings for the validator.
  if (merged.items && body.items === undefined) {
    merged.items = {
      ...merged.items,
      processId: merged.items.processId ? String(merged.items.processId) : null,
      templateId: merged.items.templateId ? String(merged.items.templateId) : null,
    };
  }
  if (body.isActive !== undefined && typeof body.isActive !== 'boolean') return { error: 'isActive must be true or false.' };
  const res = validateRuleBody(merged);
  if (res.error) return res;
  const value = { ...res.value };
  if (body.isActive !== undefined) value.isActive = body.isActive;
  return { value };
}

/** An edit starts a fresh slate: judged from today, in the outlet's own timezone. */
async function outletToday(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return todayYmd(r?.settings?.timezone || 'Asia/Kolkata');
}

/**
 * The acting outlet user as an actor. A chain member who entered this branch
 * counts as the CHAIN only if they are the chain owner or hold the full
 * `operations` grant — merely having entered a branch (e.g. a CFO) proves
 * nothing. Otherwise the branch role decides: owner => 'owner', else 'staff'.
 */
export async function outletActor(req) {
  const u = req.user || {};
  const chainPower = u.actingAs === 'group' && (u.chainTier === 'owner' || (u.groupPerms || []).includes('operations'));
  const kind = chainPower ? 'group' : (u.role === 'owner' ? 'owner' : 'staff');
  return { kind, userId: u.id || null, name: await resolveActorName(req) };
}

/** Owner or manager ROLE only. A custom role with an ops tick is not enough to judge pay. */
export function requireOwnerOrManagerRole(req, res, next) {
  if (['owner', 'manager'].includes(req.user?.role)) return next();
  return res.status(403).json({ error: 'Forbidden' });
}

/**
 * Case list + pending badge count, for a set of outlets.
 * `restaurantFilter` is an ObjectId or `{ $in: [...] }`.
 */
export async function listCasesFor(restaurantFilter, status, { skipPending = false } = {}) {
  const q = { restaurantId: restaurantFilter };
  if (status !== undefined && status !== '') {
    if (!CASE_STATUSES.includes(status)) return { error: 'Unknown status.' };
    q.status = status;
  }
  const [cases, pendingCount] = await Promise.all([
    OpsCase.find(q).sort({ createdAt: -1 }).limit(300).lean(),
    skipPending ? null : OpsCase.countDocuments({ restaurantId: restaurantFilter, status: 'pending' }),
  ]);
  return { cases, pendingCount };
}

/* ---------------------------------------------------------------- rules */

/** GET /:restaurantId/ops/rules */
export async function listRules(req, res, next) {
  try {
    const rules = await OpsRule.find({ restaurantId: req.params.restaurantId }).sort({ createdAt: -1 }).lean();
    res.json({ rules });
  } catch (err) { next(err); }
}

/** POST /:restaurantId/ops/rules — owner only (route gate). */
export async function createRule(req, res, next) {
  try {
    const { error, value } = validateRuleBody(req.body);
    if (error) return res.status(400).json({ error });
    const rule = await OpsRule.create({
      ...value,
      restaurantId: req.params.restaurantId,
      groupId: null,
      restaurantIds: [],
      activeFrom: await outletToday(req.params.restaurantId),
      isActive: req.body?.isActive === false ? false : true,
      createdBy: await outletActor(req),
    });
    res.status(201).json({ rule });
  } catch (err) { next(err); }
}

/** PATCH /:restaurantId/ops/rules/:ruleId — owner only (route gate). */
export async function updateRule(req, res, next) {
  try {
    const existing = await OpsRule.findOne({ _id: req.params.ruleId, restaurantId: req.params.restaurantId }).lean();
    if (!existing) return res.status(404).json({ error: 'Rule not found.' });
    const { error, value } = mergeRulePatch(existing, req.body);
    if (error) return res.status(400).json({ error });
    // Update operators skip the model's exactly-one-owner hook, so ownership
    // is simply never part of the $set.
    const rule = await OpsRule.findOneAndUpdate(
      { _id: existing._id, restaurantId: req.params.restaurantId },
      { $set: { ...value, activeFrom: await outletToday(req.params.restaurantId) } },
      { new: true, runValidators: true },
    ).lean();
    res.json({ rule });
  } catch (err) { next(err); }
}

/* ---------------------------------------------------------------- cases */

/** GET /:restaurantId/ops/cases?status= */
export async function listCases(req, res, next) {
  try {
    const out = await listCasesFor(new mongoose.Types.ObjectId(req.params.restaurantId), req.query.status);
    if (out.error) return res.status(400).json({ error: out.error });
    res.json(out);
  } catch (err) { next(err); }
}

/** This outlet's case, or null — a case of any other outlet is "not found". */
const ownCase = (req) => OpsCase.exists({ _id: req.params.caseId, restaurantId: req.params.restaurantId });

/** POST /:restaurantId/ops/cases/:caseId/decide — owner or manager. */
export async function decide(req, res, next) {
  try {
    if (!(await ownCase(req))) return res.status(404).json({ error: 'Case not found.' });
    const { action, amount, reason } = req.body || {};
    const done = await decideCase(req.params.caseId, { action, amount, reason, actor: await outletActor(req) });
    res.json({ case: done });
  } catch (err) { sendServiceError(err, res, next); }
}

/** POST /:restaurantId/ops/cases/:caseId/reverse — owner only (route gate). */
export async function reverse(req, res, next) {
  try {
    if (!(await ownCase(req))) return res.status(404).json({ error: 'Case not found.' });
    const done = await reverseCase(req.params.caseId, { actor: await outletActor(req), reason: req.body?.reason });
    res.json({ case: done });
  } catch (err) { sendServiceError(err, res, next); }
}

/* --------------------------------------------------------------- people */

const PEOPLE_OUTCOMES = ['done', 'late', 'missed', 'sent_back'];
const PEOPLE_MAX_DAYS = 92;
const DAY_MS = 86400000;
const ymdMs = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const msYmd = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Validate the People query. Default window: the last 7 days ending YESTERDAY
 * in `tz` (today is still being worked, so it is not yet judged).
 * Returns `{ error }` or `{ from, to, staffId, outcome }`.
 */
export function parsePeopleQuery(q = {}, tz = 'Asia/Kolkata') {
  let { from, to } = q;
  // Validate anything supplied BEFORE deriving defaults from it (and an array
  // from a repeated param is not a string).
  for (const v of [from, to]) {
    if (v !== undefined && v !== '' && (typeof v !== 'string' || !isValidYmd(v))) return { error: 'Dates must be YYYY-MM-DD.' };
  }
  if (!to) to = msYmd(ymdMs(todayYmd(tz)) - DAY_MS);
  if (!from) from = msYmd(ymdMs(to) - 6 * DAY_MS);
  if (from > to) return { error: 'The start date is after the end date.' };
  if ((ymdMs(to) - ymdMs(from)) / DAY_MS + 1 > PEOPLE_MAX_DAYS) return { error: `Pick at most ${PEOPLE_MAX_DAYS} days.` };
  const out = { from, to, staffId: null, outcome: null };
  if (q.staffId !== undefined && q.staffId !== '') {
    if (!isId(q.staffId)) return { error: 'Choose a valid person.' };
    out.staffId = new mongoose.Types.ObjectId(q.staffId);
  }
  if (q.outcome !== undefined && q.outcome !== '') {
    if (!PEOPLE_OUTCOMES.includes(q.outcome)) return { error: 'Unknown outcome.' };
    out.outcome = q.outcome;
  }
  return out;
}

/**
 * Load and build the People report for a set of outlets.
 * `restaurantFilter` is an ObjectId or `{ $in }`; `branchNames` maps id -> name
 * and is stamped on every row so the chain table can show a branch column.
 */
export async function loadPeopleReport(restaurantFilter, { from, to, staffId, outcome }, branchNames = new Map()) {
  const person = staffId ? { staffId } : {};
  const [outcomes, cases, adjustments] = await Promise.all([
    OpsOutcome.find({ restaurantId: restaurantFilter, ymd: { $gte: from, $lte: to }, ...person }).lean(),
    OpsCase.find({ restaurantId: restaurantFilter, ...person, evidence: { $elemMatch: { ymd: { $gte: from, $lte: to } } } }).lean(),
    // All-time on purpose: "unsettled" is what is owed now, not what accrued in the range.
    StaffAdjustment.find({
      restaurantId: restaurantFilter, kind: 'penalty', settledAt: null, payRunId: null, 'voided.isVoided': { $ne: true }, ...person,
    }).lean(),
  ]);
  const report = buildPeopleReport({ outcomes, cases, adjustments, range: { from, to } });
  // R29: totals, rate and money come from the FULL set; the outcome filter only
  // narrows what is listed (items, who is listed, no-one-to-charge rows).
  if (outcome) {
    for (const p of report.people) p.items = p.items.filter((i) => i.outcome === outcome);
    report.people = report.people.filter((p) => p.items.length > 0);
    report.noOneToCharge = report.noOneToCharge.filter((r) => r.outcome === outcome);
  }
  const nameOf = (rid) => branchNames.get(String(rid)) || '';
  for (const p of report.people) p.branchName = nameOf(p.restaurantId);
  for (const r of report.noOneToCharge) r.branchName = nameOf(r.restaurantId);
  return { ...report, from, to };
}

/** Send JSON, or the CSV download when `asCsv`. */
export function sendPeople(res, report, asCsv) {
  if (!asCsv) return res.json(report);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="ops-people-${report.from}-to-${report.to}.csv"`);
  return res.send(toCsv(peopleCsvRows(report)));
}

/** GET /:restaurantId/ops/people[.csv] — owner or manager role. */
export const listPeople = (asCsv) => async (req, res, next) => {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('name settings.timezone').lean();
    const q = parsePeopleQuery(req.query, r?.settings?.timezone || 'Asia/Kolkata');
    if (q.error) return res.status(400).json({ error: q.error });
    const rid = new mongoose.Types.ObjectId(req.params.restaurantId);
    const report = await loadPeopleReport(rid, q, new Map([[String(rid), r?.name || '']]));
    sendPeople(res, report, asCsv);
  } catch (err) { next(err); }
};
