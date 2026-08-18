import OpsTask from '../models/OpsTask.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { staffActor } from '../services/opsActor.service.js';
import { createNotification, resolveByRef } from '../services/notification.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';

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
  const me = String(user?.id || '');
  return tasks.filter((t) => {
    const a = t.assignee || {};
    if (a.kind === 'staff') return String(a.staffId || '') === me;
    return a.role === user?.role;
  });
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
    const ymd = date || new Date().toISOString().slice(0, 10);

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
