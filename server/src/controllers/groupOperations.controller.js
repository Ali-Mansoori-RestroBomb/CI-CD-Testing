import OpsTask from '../models/OpsTask.js';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { forEachBranch } from '../services/groupFanout.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { historyEvent } from './opsTask.controller.js';
import { createNotification } from '../services/notification.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';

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
  }));
  return { branches, totalTasks: branches.reduce((n, b) => n + b.tasks.length, 0) };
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
    const ymd = date || new Date().toISOString().slice(0, 10);

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const rows = await forEachBranch(group, async (restaurant) => {
      // A branch that has not turned ops on is `notEnabled`, never zero. The
      // chain-level equivalent of the never_fired mistake: without this, every
      // branch that has not adopted the feature ranks as catastrophically
      // behind rather than simply not using it.
      if (!restaurant.flags?.ops) return { notEnabled: true };
      await materialiseTasks(restaurant._id, ymd);
      const tasks = await OpsTask.find({ restaurantId: restaurant._id, dueYmd: ymd }).sort({ _id: 1 }).lean();
      return { tasks };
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
