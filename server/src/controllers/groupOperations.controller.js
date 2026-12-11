import OpsTask from '../models/OpsTask.js';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { forEachBranch } from '../services/groupFanout.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { historyEvent, transitionProblem, editProblem, editableFields } from './opsTask.controller.js';
import { createNotification, resolveByRef } from '../services/notification.service.js';
import { isValidYmd, todayYmd } from '../services/opsRecurrence.service.js';
import { loadComplianceItems, buildComplianceReport } from '../services/opsCompliance.service.js';
import { reportRange } from './opsReport.controller.js';
import OpsAward from '../models/OpsAward.js';
import Staff from '../models/Staff.js';
import { STAFF_ROLES } from '../models/OpsProcess.js';

/**
 * The acting member's group.
 *
 * `requireGroupContext` only CHECKS `req.user.groupId` — it sets neither
 * `req.group` nor `req.groupMember`, so both must be loaded here. This is the
 * same four-line helper group.controller.js uses; kept local rather than
 * exported from there, because importing it would drag that controller's whole
 * dependency tree into this one.
 */
async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}

/** The chain executive acting, as an actor for history and createdBy. */
async function groupActor(req) {
  const m = await GroupMember.findById(req.user?.id).select('name title').lean();
  return {
    kind: 'group',
    userId: req.user?.id || null,
    // Falls back to the title ("COO") and then the email — a blank name in a
    // history entry is the one thing the timeline must never say.
    name: m?.name || m?.title || req.user?.email || 'Head office',
  };
}

/**
 * Flatten forEachBranch's rows into one payload.
 *
 * A branch that threw keeps its row with an `error` and an empty task list —
 * dropping it would make a broken outlet look like a compliant one, which is
 * the worst possible failure for a screen whose whole job is spotting the
 * outlet that is not keeping up.
 */
export function summariseBranchRows(rows) {
  const branches = rows.map((r) => ({
    restaurantId: r.restaurantId,
    name: r.name,
    city: r.city ?? null,
    error: r.error || null,
    notEnabled: Boolean(r.value?.notEnabled),
    tasks: r.value?.tasks || [],
    staff: r.value?.staff || [],
  }));
  return { branches, totalTasks: branches.reduce((n, b) => n + b.tasks.length, 0) };
}

/**
 * Why this assignee cannot be used for a task in this branch, or null.
 *
 * `staffIds` is every active staff id ON THE TARGET BRANCH. Checking against
 * it is the point: without this, `req.body.assignee` went straight into the
 * document, so a chain member could name a staffId from ANY outlet on the
 * platform and the task — plus its push notification — would land on a
 * stranger in a restaurant they have nothing to do with.
 *
 * An unknown `kind` is refused rather than defaulted to 'role': silently
 * reassigning to a role work the caller meant for a person is a wrong answer
 * that looks like a working feature.
 */
export function assigneeProblem(assignee, staffIds = []) {
  if (!assignee) return null;                       // omitted entirely -> the model's role default
  const a = assignee;
  if (a.kind === 'role') return STAFF_ROLES.includes(a.role) ? null : 'Choose who this is for.';
  if (a.kind === 'staff') {
    if (!a.staffId) return 'Choose who this is for.';
    return staffIds.some((id) => String(id) === String(a.staffId))
      ? null
      : 'That person is not on that branch’s team.';
  }
  return 'Choose who this is for.';
}

/** Active staff on one branch, for the chain composer's person picker. */
export async function listBranchStaff(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const restaurantId = String(req.query.restaurantId || '').trim();
    // Same ownership check every other write here makes — the id comes from
    // the query string and is attacker-controlled, so a branch outside this
    // chain must MISS rather than return somebody else's team.
    const link = (group.branches || []).find((b) => String(b.restaurantId) === restaurantId);
    if (!link) return res.status(404).json({ error: 'That branch is not part of this chain.' });

    const staff = await Staff.find({ restaurantId, isActive: { $ne: false } })
      .select('name role').sort({ name: 1 }).lean();
    res.json({ staff: staff.map((s) => ({ _id: String(s._id), name: s.name, role: s.role })) });
  } catch (err) { next(err); }
}

/** What is wrong with a chain create request, or null. */
export function branchProblem(body = {}) {
  if (!body.restaurantId) return 'Choose which branch this is for.';
  if (!String(body.title || '').trim()) return 'Give this task a title.';
  if (!isValidYmd(String(body.dueYmd || '').trim())) return 'Choose a day this is due.';
  return null;
}

export async function listGroupTasks(req, res, next) {
  try {
    const date = String(req.query.date || '').trim();
    if (date && !isValidYmd(date)) return res.status(400).json({ error: 'Bad date.' });
    const ymd = date || todayYmd();

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const rows = await forEachBranch(group, async (restaurant) => {
      // A branch that has not turned ops on is `notEnabled`, never zero. The
      // chain-level equivalent of the never_fired mistake: without this, every
      // branch that has not adopted the feature ranks as catastrophically
      // behind rather than simply not using it.
      if (!restaurant.flags?.ops) return { notEnabled: true };
      await materialiseTasks(restaurant._id, ymd);
      const [tasks, staff] = await Promise.all([
        OpsTask.find({ restaurantId: restaurant._id, dueYmd: ymd }).sort({ _id: 1 }).lean(),
        // Carried alongside so head office can REASSIGN a task to a named
        // person without a second round trip per branch. Names only — this is
        // a picker, not a team roster.
        Staff.find({ restaurantId: restaurant._id, isActive: { $ne: false } })
          .select('name role').sort({ name: 1 }).lean(),
      ]);
      return { tasks, staff: staff.map((x) => ({ _id: String(x._id), name: x.name, role: x.role })) };
    });

    res.json({ date: ymd, ...summariseBranchRows(rows) });
  } catch (err) { next(err); }
}

export async function createGroupTask(req, res, next) {
  try {
    const problem = branchProblem(req.body);
    if (problem) return res.status(400).json({ error: problem });

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const restaurantId = String(req.body.restaurantId);
    // The branch must belong to THIS group, and not be view-only. Checking the
    // id against the group's own branch list, rather than trusting the body, is
    // what stops a member of one chain writing a task into another chain's
    // outlet — req.body.restaurantId is attacker-controlled.
    const link = (group.branches || []).find((b) => String(b.restaurantId) === restaurantId);
    if (!link) return res.status(404).json({ error: 'That branch is not part of this chain.' });
    if (link.access === 'view') return res.status(403).json({ error: 'You have read-only access to that branch.' });

    const restaurant = await Restaurant.findById(restaurantId).select('flags.ops').lean();
    if (!restaurant?.flags?.ops) return res.status(400).json({ error: 'That branch does not have Operations turned on yet.' });

    // Validate the assignee against THIS branch's own team before writing.
    const staffIds = (await Staff.find({ restaurantId, isActive: { $ne: false } }).select('_id').lean())
      .map((s) => String(s._id));
    const who = assigneeProblem(req.body.assignee, staffIds);
    if (who) return res.status(400).json({ error: who });

    const actor = await groupActor(req);
    const doc = await OpsTask.create({
      restaurantId,
      title: String(req.body.title).trim(),
      details: String(req.body.details || '').trim(),
      assignee: req.body.assignee || { kind: 'role' },
      proof: req.body.proof || 'none',
      dueYmd: String(req.body.dueYmd).trim(),
      dueTime: String(req.body.dueTime || '').trim(),
      createdBy: actor,
      // The task lives in the OUTLET. groupId records who set it, so the chain
      // can find its own again — deleting the group leaves the outlet intact.
      source: 'chain',
      groupId: group._id,
      history: [historyEvent(actor, 'created'), historyEvent(actor, 'assigned')],
    });

    const a = doc.assignee || {};
    await createNotification(req.app.get('io'), {
      restaurantId,
      userId: a.kind === 'staff' && a.staffId ? a.staffId : null,
      type: 'ops_task_assigned',
      title: 'New task from head office',
      body: doc.title,
      refType: 'ops_task',
      refId: doc._id,
      deepLink: '/ops?tab=tasks',
    });

    res.status(201).json({ task: doc.toObject() });
  } catch (err) { next(err); }
}

/**
 * One row per branch, ranked, plus a chain average.
 *
 * A branch that failed to load and a branch that has not turned Operations on
 * are BOTH excluded from the average and BOTH kept in the list — with
 * `totals: null` so no reader can mistake either for 0%. Folding them in as
 * zero is the chain-level twin of the never_fired mistake: it would make every
 * branch that has simply not adopted the feature look catastrophic, and the
 * ranking would mean nothing on the COO's very first screen.
 */
export function summariseCompliance(rows) {
  const branches = rows.map((r) => {
    const scoreable = !r.error && !r.value?.notEnabled;
    return {
      restaurantId: r.restaurantId,
      name: r.name,
      city: r.city ?? null,
      error: r.error || null,
      notEnabled: Boolean(r.value?.notEnabled),
      totals: scoreable ? (r.value?.report?.totals || null) : null,
      report: scoreable ? (r.value?.report || null) : null,
    };
  });

  // `rate: null` means nothing was due in the range — real, but not a score.
  const rated = branches.filter((b) => typeof b.totals?.rate === 'number');
  const chainRate = rated.length
    ? Math.round(rated.reduce((n, b) => n + b.totals.rate, 0) / rated.length)
    : null;

  return {
    branches: branches.sort((a, b) => {
      const ar = typeof a.totals?.rate === 'number';
      const br = typeof b.totals?.rate === 'number';
      // Unscoreable branches sort LAST so they never read as the worst
      // performer, which is what a naive "nulls first" sort would say.
      if (ar !== br) return ar ? -1 : 1;
      if (!ar) return 0;
      return a.totals.rate - b.totals.rate;
    }),
    chainRate,
    scoredCount: branches.filter((b) => b.totals !== null).length,
  };
}

/** GET /group/operations/compliance?from&to */
export async function getGroupCompliance(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const rows = await forEachBranch(group, async (restaurant) => {
      if (!restaurant.flags?.ops) return { notEnabled: true };
      // Each branch is scored on ITS OWN business day, so an outlet in a
      // different timezone is not judged against another's calendar.
      const today = todayYmd(restaurant.settings?.timezone || 'Asia/Kolkata');
      const { from, to, problem } = reportRange(req.query, today);
      if (problem) throw new Error(problem);
      const items = await loadComplianceItems(restaurant._id, from, to, today);
      return { report: buildComplianceReport({ items, from, to }) };
    });

    const { from, to } = reportRange(req.query, todayYmd());
    res.json({ from, to, ...summariseCompliance(rows) });
  } catch (err) { next(err); }
}

/** What is wrong with a chain award request, or null. */
export function groupAwardProblem(body = {}) {
  if (!body.restaurantId) return 'Choose which branch this is for.';
  if (!body.staffId) return 'Choose who this is for.';
  const from = String(body.periodFrom || '').trim();
  const to = String(body.periodTo || '').trim();
  if (!isValidYmd(from) || !isValidYmd(to)) return 'Give the period as two dates.';
  if (from > to) return 'The period must start before it ends.';
  if (String(body.reason || '').length > 500) return 'Keep the reason shorter than 500 characters.';
  return null;
}

/**
 * POST /group/operations/awards
 *
 * SILENT, like its outlet twin — no notification, no push. The award goes on
 * the person's record inside their own outlet; `groupId` records who gave it,
 * so deleting the chain leaves the recognition intact.
 */
export async function createGroupAward(req, res, next) {
  try {
    const problem = groupAwardProblem(req.body);
    if (problem) return res.status(400).json({ error: problem });

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const restaurantId = String(req.body.restaurantId);
    // Same check createGroupTask makes, for the same reason: the branch id is
    // attacker-controlled, so it is matched against the group's OWN list.
    const link = (group.branches || []).find((b) => String(b.restaurantId) === restaurantId);
    if (!link) return res.status(404).json({ error: 'That branch is not part of this chain.' });
    if (link.access === 'view') return res.status(403).json({ error: 'You have read-only access to that branch.' });

    const { staffId, periodFrom, periodTo } = req.body;
    const existing = await OpsAward.findOne({ restaurantId, staffId, periodFrom, periodTo }).lean();
    if (existing) return res.status(200).json({ award: existing, alreadyAwarded: true });

    const staff = await Staff.findOne({ _id: staffId, restaurantId }).select('name').lean();
    if (!staff) return res.status(404).json({ error: 'That person is not on that branch’s team.' });

    const doc = await OpsAward.create({
      restaurantId,
      staffId,
      staffName: staff.name || '',
      periodFrom,
      periodTo,
      reason: String(req.body.reason || '').trim(),
      awardedBy: await groupActor(req),
      groupId: group._id,
    });
    res.status(201).json({ award: doc.toObject() });
  } catch (err) { next(err); }
}

/** GET /group/operations/awards?from&to — every branch's awards in one list. */
export async function listGroupAwards(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const rows = await forEachBranch(group, async (restaurant) => {
      const q = { restaurantId: restaurant._id };
      // Overlap, not containment — see the outlet controller.
      if (isValidYmd(from) && isValidYmd(to)) {
        q.periodFrom = { $lte: to };
        q.periodTo = { $gte: from };
      }
      return { awards: await OpsAward.find(q).sort({ awardedAt: -1 }).lean() };
    });

    const branches = rows.map((r) => ({
      restaurantId: r.restaurantId,
      name: r.name,
      error: r.error || null,
      awards: r.value?.awards || [],
    }));
    res.json({ branches, total: branches.reduce((n, b) => n + b.awards.length, 0) });
  } catch (err) { next(err); }
}

/**
 * The task, if it lives in a branch of THIS chain and that branch is writable.
 *
 * The task id comes from the URL and is attacker-controlled, so ownership is
 * proved from the group's own branch list — never from the task's own
 * restaurantId taken on trust.
 */
async function loadBranchTask(req) {
  const group = await loadGroup(req);
  if (!group) return { error: [404, 'Group not found'] };

  const task = await OpsTask.findById(req.params.taskId);
  if (!task) return { error: [404, 'Task not found.'] };

  const link = (group.branches || []).find((b) => String(b.restaurantId) === String(task.restaurantId));
  if (!link) return { error: [404, 'Task not found.'] };
  if (link.access === 'view') return { error: [403, 'You have read-only access to that branch.'] };

  return { group, task };
}

/** POST /group/operations/tasks/:taskId/review — accept or send back. */
export async function reviewGroupTask(req, res, next) {
  try {
    const action = String(req.body?.action || '').trim();
    if (action !== 'accept' && action !== 'flag') return res.status(400).json({ error: 'Unknown action.' });

    const { task, error } = await loadBranchTask(req);
    if (error) return res.status(error[0]).json({ error: error[1] });

    // The SAME state machine the outlet uses. A COO must not be able to accept
    // work that was never handed in just because they came through a different
    // door.
    const problem = transitionProblem(task, action, req.body);
    if (problem) return res.status(400).json({ error: problem });

    const actor = await groupActor(req);
    const reason = String(req.body?.reason || '').trim();
    const restaurantId = String(task.restaurantId);

    task.status = action === 'accept' ? 'accepted' : 'flagged';
    task.reviewedBy = { userId: actor.userId, name: actor.name };
    task.reviewedAt = new Date();
    task.flagReason = action === 'flag' ? reason : '';
    task.history.push(historyEvent(actor, action === 'accept' ? 'accepted' : 'flagged', reason));
    await task.save();

    const io = req.app.get('io');
    await resolveByRef(io, { restaurantId, type: 'ops_task_submitted', refId: task._id });
    if (action === 'flag') {
      const a = task.assignee || {};
      await createNotification(io, {
        restaurantId,
        userId: a.kind === 'staff' && a.staffId ? a.staffId : null,
        type: 'ops_task_flagged',
        title: 'A task needs redoing',
        body: `${task.title} — ${reason}`,
        refType: 'ops_task',
        refId: task._id,
        deepLink: '/ops?tab=tasks',
      });
    }
    res.json({ task: task.toObject() });
  } catch (err) { next(err); }
}

/** PATCH /group/operations/tasks/:taskId — change an unfinished task. */
export async function updateGroupTask(req, res, next) {
  try {
    const { task, error } = await loadBranchTask(req);
    if (error) return res.status(error[0]).json({ error: error[1] });

    const problem = editProblem(task, req.body);
    if (problem) return res.status(400).json({ error: problem });

    const restaurantId = String(task.restaurantId);
    if (req.body.assignee !== undefined) {
      const staffIds = (await Staff.find({ restaurantId, isActive: { $ne: false } }).select('_id').lean())
        .map((x) => String(x._id));
      const who = assigneeProblem(req.body.assignee, staffIds);
      if (who) return res.status(400).json({ error: who });
    }

    const before = String(task.assignee?.staffId || task.assignee?.role || '');
    Object.assign(task, editableFields(req.body));
    const after = String(task.assignee?.staffId || task.assignee?.role || '');

    const actor = await groupActor(req);
    if (after !== before) task.history.push(historyEvent(actor, 'reassigned'));
    await task.save();

    if (after !== before) {
      const io = req.app.get('io');
      const a = task.assignee || {};
      await resolveByRef(io, { restaurantId, type: 'ops_task_assigned', refId: task._id });
      await createNotification(io, {
        restaurantId,
        userId: a.kind === 'staff' && a.staffId ? a.staffId : null,
        type: 'ops_task_assigned',
        title: 'A task was reassigned to you',
        body: task.title,
        refType: 'ops_task',
        refId: task._id,
        deepLink: '/ops?tab=tasks',
      });
    }
    res.json({ task: task.toObject() });
  } catch (err) { next(err); }
}
