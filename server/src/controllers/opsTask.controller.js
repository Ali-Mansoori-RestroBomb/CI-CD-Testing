import OpsTask from '../models/OpsTask.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { staffActor } from '../services/opsActor.service.js';
import { createNotification, resolveByRef } from '../services/notification.service.js';
import { isValidYmd, todayYmd } from '../services/opsRecurrence.service.js';

/** One append-only timeline entry. Pure, so the shape is testable. */
export function historyEvent(actor, action, detail = '') {
  return { at: new Date(), actor, action, detail };
}

/**
 * Why `action` cannot be applied to `task`, as one sentence, or null.
 *
 * Pure and exported so every illegal transition is asserted individually
 * without standing up Express or Mongo.
 */
export function transitionProblem(task, action, body = {}) {
  if (action === 'submit') {
    if (task.status === 'accepted') return 'This task has already been accepted.';
    if (task.status === 'submitted') return 'This task has already been submitted.';
    const note = String(body.note || '').trim();
    const photos = Array.isArray(body.photoUrls) ? body.photoUrls.filter(Boolean) : [];
    if (task.proof === 'note' && !note) return 'This task needs a note.';
    if (task.proof === 'photo' && !photos.length) return 'This task needs a photo.';
    return null;
  }
  if (action === 'accept' || action === 'flag') {
    // Reviewing an open task is reviewing nothing. Allowing it would let a
    // COO "accept" work that was never done, which is the one thing the
    // record must never be able to say.
    if (task.status !== 'submitted') return 'This task has not been done yet, so there is nothing to review.';
    if (action === 'flag' && !String(body.reason || '').trim()) return 'Say what is wrong, so it can be fixed.';
    return null;
  }
  return 'Unknown action.';
}

/**
 * Owners and managers see everything. Everyone else sees what is theirs — by
 * name, or by a role they hold.
 *
 * A role-assigned task is visible to every holder of the role on purpose:
 * that is what "the kitchen does this" means, and hiding it from all of them
 * because it names no individual is how work goes undone.
 */
export function visibleTo(tasks, user) {
  if (user?.role === 'owner' || user?.role === 'manager') return tasks;
  return tasks.filter((t) => assignedToUser(t.assignee, user));
}

/**
 * Is this assignee the caller — by name, or by a role they hold? The one
 * "mine" rule, shared by the task list, the staff app's My Ops, and the
 * checklist tick gate.
 */
export function assignedToUser(assignee, user) {
  const a = assignee || {};
  if (a.kind === 'staff') return String(a.staffId || '') === String(user?.id || '');
  return a.role === user?.role;
}

/** An assignee that names nobody: no person, and a role of none. */
export function isUnassigned(assignee) {
  const a = assignee || {};
  return a.kind === 'staff' ? !a.staffId : !a.role;
}

/**
 * Why this task cannot be edited, or null.
 *
 * Only work that has NOT been handed in may be changed. Editing after
 * submission would rewrite what the record says was asked for, after somebody
 * already did it — send it back instead, which is what the flag is for and
 * leaves a trail. A sent-back task is editable again on purpose: the ask
 * itself may have been the problem.
 */
export function editProblem(task, body = {}) {
  if (task.status === 'submitted' || task.status === 'accepted') {
    return 'This task has already been handed in. Send it back if it needs changing.';
  }
  if (body.title !== undefined && !String(body.title).trim()) return 'Give this task a title.';
  if (body.dueYmd !== undefined && !isValidYmd(String(body.dueYmd).trim())) return 'Choose a day this is due.';
  return null;
}

/**
 * The subset of a request body a caller may write to a task.
 *
 * Never spread `req.body` into the document: `status`, `history` and
 * `submittedBy` ARE the record, and a caller must not be able to post their
 * way past the state machine. An omitted field is left alone rather than
 * blanked, so a partial edit does not erase what it did not mention.
 */
export function editableFields(body = {}) {
  const out = {};
  if (body.title !== undefined) out.title = String(body.title).trim();
  if (body.details !== undefined) out.details = String(body.details).trim();
  if (body.dueYmd !== undefined) out.dueYmd = String(body.dueYmd).trim();
  if (body.dueTime !== undefined) out.dueTime = String(body.dueTime).trim();
  if (body.proof !== undefined) out.proof = body.proof;
  if (body.assignee !== undefined) out.assignee = body.assignee;
  return out;
}

/** The audience for a task's notifications: one person, or a role. */
function audienceFor(task) {
  const a = task.assignee || {};
  return a.kind === 'staff' && a.staffId ? { userId: a.staffId } : { userId: null };
}

export async function listTasks(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const date = String(req.query.date || '').trim();
    if (date && !isValidYmd(date)) return res.status(400).json({ error: 'Bad date.' });
    const ymd = date || todayYmd();

    // Lazy materialisation, same contract as Today: whoever opens the screen
    // first creates the day's instances, and the unique index keeps a race to
    // one.
    await materialiseTasks(restaurantId, ymd);

    const rows = await OpsTask.find({ restaurantId, dueYmd: ymd }).sort({ _id: 1 }).lean();
    res.json({ date: ymd, tasks: visibleTo(rows, req.user) });
  } catch (err) { next(err); }
}

export async function createTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Give this task a title.' });
    const dueYmd = String(req.body?.dueYmd || '').trim();
    if (!isValidYmd(dueYmd)) return res.status(400).json({ error: 'Choose a day this is due.' });

    const actor = await staffActor(req);
    const doc = await OpsTask.create({
      restaurantId,
      title,
      details: String(req.body?.details || '').trim(),
      assignee: req.body?.assignee || { kind: 'role' },
      proof: req.body?.proof || 'none',
      dueYmd,
      dueTime: String(req.body?.dueTime || '').trim(),
      createdBy: actor,
      history: [historyEvent(actor, 'created'), historyEvent(actor, 'assigned')],
    });

    await createNotification(req.app.get('io'), {
      restaurantId,
      ...audienceFor(doc),
      type: 'ops_task_assigned',
      title: 'New task for you',
      body: doc.title,
      refType: 'ops_task',
      refId: doc._id,
      deepLink: '/ops?tab=tasks',
    });

    res.status(201).json({ task: doc.toObject() });
  } catch (err) { next(err); }
}

export async function updateTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const task = await OpsTask.findOne({ _id: req.params.taskId, restaurantId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const problem = editProblem(task, req.body);
    if (problem) return res.status(400).json({ error: problem });

    const fields = editableFields(req.body);
    const before = String(task.assignee?.staffId || task.assignee?.role || '');
    Object.assign(task, fields);
    const after = String(task.assignee?.staffId || task.assignee?.role || '');

    const actor = await staffActor(req);
    // A reassignment is a distinct event, not a silent field change — the
    // person who lost it and the person who gained it both matter later.
    if (after !== before) task.history.push(historyEvent(actor, 'reassigned'));
    await task.save();

    if (after !== before) {
      const io = req.app.get('io');
      await resolveByRef(io, { restaurantId, type: 'ops_task_assigned', refId: task._id });
      await createNotification(io, {
        restaurantId,
        ...audienceFor(task),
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

export async function submitTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const task = await OpsTask.findOne({ _id: req.params.taskId, restaurantId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (!visibleTo([task.toObject()], req.user).length) return res.status(403).json({ error: 'This task is not yours.' });

    const problem = transitionProblem(task, 'submit', req.body);
    if (problem) return res.status(400).json({ error: problem });

    const actor = await staffActor(req);
    const photos = Array.isArray(req.body?.photoUrls) ? req.body.photoUrls.filter(Boolean) : [];

    // Status and history in ONE save. A follow-up write leaves a window in
    // which the timeline disagrees with the status, and the timeline is the
    // thing being trusted in a dispute.
    task.status = 'submitted';
    task.submittedBy = { userId: actor.userId, name: actor.name };
    task.submittedAt = new Date();
    task.note = String(req.body?.note || '').trim();
    task.photoUrls = photos;
    task.history.push(historyEvent(actor, 'submitted', photos.length ? `${photos.length} photo(s)` : ''));
    await task.save();

    const io = req.app.get('io');
    // Clear the assignment bell before raising the review bell: the dedupe
    // index is unique per {restaurantId, type, refId} on UNRESOLVED docs, so
    // an unresolved old notification silences the new one.
    await resolveByRef(io, { restaurantId, type: 'ops_task_assigned', refId: task._id });
    await createNotification(io, {
      restaurantId,
      userId: null, // review traffic goes to the reviewers, by role
      type: 'ops_task_submitted',
      title: 'Task done, ready to review',
      body: `${task.title} — ${actor.name}`,
      refType: 'ops_task',
      refId: task._id,
      deepLink: '/ops?tab=tasks',
    });

    res.json({ task: task.toObject() });
  } catch (err) { next(err); }
}

export async function reviewTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const action = String(req.body?.action || '').trim();
    if (action !== 'accept' && action !== 'flag') return res.status(400).json({ error: 'Unknown action.' });

    const task = await OpsTask.findOne({ _id: req.params.taskId, restaurantId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const problem = transitionProblem(task, action, req.body);
    if (problem) return res.status(400).json({ error: problem });

    const actor = await staffActor(req);
    const reason = String(req.body?.reason || '').trim();

    task.status = action === 'accept' ? 'accepted' : 'flagged';
    task.reviewedBy = { userId: actor.userId, name: actor.name };
    task.reviewedAt = new Date();
    task.flagReason = action === 'flag' ? reason : '';
    task.history.push(historyEvent(actor, action === 'accept' ? 'accepted' : 'flagged', reason));
    await task.save();

    const io = req.app.get('io');
    await resolveByRef(io, { restaurantId, type: 'ops_task_submitted', refId: task._id });
    if (action === 'flag') {
      await createNotification(io, {
        restaurantId,
        ...audienceFor(task),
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
