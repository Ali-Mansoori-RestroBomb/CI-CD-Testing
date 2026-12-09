import crypto from 'crypto';
import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { materialiseAll } from '../services/opsRun.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';
import { putPublicObject } from '../services/storage.service.js';
// Reused rather than copied (task-5 review, finding B): one implementation
// of "does the caller own this outlet" for the whole `ops` feature.
import { ownsRestaurant } from './opsProcess.controller.js';
import { assignedToUser, isUnassigned } from './opsTask.controller.js';

const ALLOWED_PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Most proof photos one checklist entry may carry (9T-24). */
export const MAX_ENTRY_PHOTOS = 6;

/**
 * The photos on an entry, whichever shape it was stored in. A run ticked
 * before `photoUrls` existed holds only `photoUrl`; one ticked after holds
 * both (photoUrl = the first). Every reader goes through here so neither
 * shape is ever shown as "no photo".
 */
export function entryPhotos(e) {
  if (Array.isArray(e?.photoUrls) && e.photoUrls.length) return e.photoUrls.filter(Boolean).map(String);
  return e?.photoUrl ? [String(e.photoUrl)] : [];
}

/**
 * The photos a tick request carries: `photoUrls` (current clients) and/or the
 * legacy single `photoUrl` (an older client still in a browser cache). Trimmed,
 * de-duplicated, order kept.
 */
function requestPhotos(body = {}) {
  const list = Array.isArray(body.photoUrls) ? body.photoUrls : [];
  const all = [...list, body.photoUrl].map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean);
  return [...new Set(all)];
}

/** Today in IST, the business date the rest of the product uses. */
function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * The real name behind a tick, not the identity string in the JWT.
 *
 * `authenticate` (auth.middleware.js) never puts `.name` on `req.user`, and
 * neither the owner nor staff token carries a name claim — check
 * `auth.controller.js`'s `signToken({ id, restaurantId, email, role,
 * modulePerms })` for staff, `signToken({ id, restaurantId, email, role })`
 * for an owner. Both `Staff.name` and `Restaurant.owner.name` exist in the
 * DB regardless. Left at `req.user?.email || ''`, `doneByName` would show an
 * email for everyone and NOTHING for phone-only staff — the schema's own
 * comment on `Staff.email` says a cashier or kitchen hand "reliably has a
 * phone and often has no email," and cashier/kitchen/captain are exactly the
 * roles `requireOpsAccess` newly admits to this endpoint. Attribution is the
 * entire point of an ops log, so the name is resolved here at tick time
 * instead of trusted from the token.
 *
 * An owner's identity is the `Restaurant` document itself — `id: restaurant.
 * _id` is what `signToken` issues for the owner role (auth.controller.js) —
 * so `owner.name` lives on that same document, not on a `Staff` row.
 */
async function resolveActorName(req) {
  const id = req.user?.id;
  if (!id) return req.user?.email || '';
  if (req.user?.role === 'owner') {
    const restaurant = await Restaurant.findById(id).select('owner.name').lean();
    return restaurant?.owner?.name || req.user?.email || '';
  }
  const staff = await Staff.findById(id).select('name').lean();
  return staff?.name || req.user?.email || '';
}

export async function getToday(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    // Controller-level tenant check (task-5 review, finding B): the route
    // chain's `requireOutletMatch` already enforces this, but this file's
    // functions are exercised directly by unit tests with no Express in
    // front of them (see opsRun.controller.test.js), and mirroring
    // `opsProcess.controller.js`'s belt-and-braces pattern here means a
    // future reordering of the route gate cannot silently reopen this.
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });

    // DEVIATION from the brief: the brief validated `?date=` with a shape-only
    // regex (`/^\d{4}-\d{2}-\d{2}$/`) and fell back to today's date on
    // anything that failed it — which silently ACCEPTS a shape-valid but
    // impossible date like '2026-02-30' (Date.UTC rolls it forward to March
    // 2nd rather than failing), materialising and storing a run under a date
    // that never happened. A caller that explicitly asks for an impossible
    // date is refused instead of quietly redirected to today; only an absent
    // date falls back. `isValidYmd` reuses the exact round-trip check
    // `appliesOn` already relies on for the same reason.
    const rawDate = req.query.date;
    let date;
    if (rawDate === undefined || rawDate === null || rawDate === '') {
      date = todayIST();
    } else if (isValidYmd(String(rawDate))) {
      date = String(rawDate);
    } else {
      return res.status(400).json({ error: 'Invalid date.' });
    }

    const runs = await materialiseAll(restaurantId, date);
    // `tasks`, not just `name` (task-7 review round 3): `materialiseRun` uses
    // `$setOnInsert`, so a run materialised before autoSource-snapshotting
    // existed is never rebuilt — its entries permanently lack `autoSource`,
    // which resurrects the exact bug Important 2 fixed (a pending system-fed
    // task reads as ordinary and hand-tickable, and 400s the moment someone
    // tries). The entry's own snapshot stays authoritative when present
    // (renaming/deleting a task must not rewrite what an old run says
    // happened — same rule as label/phase/proof); this only fills the hole
    // for a run that predates the snapshot.
    // NOT `.lean()`: `categories` carries a schema-level DEFAULT
    // (OpsProcess.js), applied only on hydration. A pre-migration process has
    // no `categories` field on disk, so `.lean()` returns `categories:
    // undefined` for it — the `categoryLabel` fallback three lines below then
    // has nothing to look the key up against and falls all the way through to
    // the bare KEY (e.g. `"opening"`, lowercase, un-humanised) as a staff-
    // screen section heading instead of the real default label ("Opening").
    // Hydrating is what actually seeds the three defaults in memory for a
    // restaurant that hasn't been through migrate-ops-categories.js yet.
    const processes = await OpsProcess.find({ restaurantId }).select('name tasks categories');
    const names = new Map(processes.map((p) => [String(p._id), p.name]));
    const processById = new Map(processes.map((p) => [String(p._id), p]));

    res.json({
      date,
      runs: runs.map((r) => {
        const process = processById.get(String(r.processId));
        const liveTasks = new Map((process?.tasks || []).map((t) => [String(t._id), t]));
        return {
          id: String(r._id),
          processId: String(r.processId),
          processName: names.get(String(r.processId)) || 'Process',
          entries: r.entries.map((e) => {
            const liveTask = liveTasks.get(String(e.taskId));
            // Task 3 review: `category`/`categoryLabel` are deliberately NOT
            // required on EntrySchema (see its own docblock) for the same
            // reason `autoSource` above isn't — a run materialised before
            // this deploy, or in the window before migrate-ops-categories.js
            // actually runs against this restaurant, has neither field on
            // some entries. Unlike `autoSource` though, the CLIENT GROUPS
            // THE STAFF CHECKLIST BY THIS FIELD — projecting it bare would
            // land such an entry in an unnamed section, or drop it, not just
            // hide a button.
            //
            // Two SNAPSHOT layers, kept adjacent, ranked above the live task:
            // `e.category` (post-Task-2) and `e.get('phase')` (pre-Task-2,
            // the run's own record of what the task's section was AT THE
            // TIME, not what it is now) both describe what THIS RUN says
            // happened — same rule as label/proof/autoSource: a task
            // re-categorised later must not rewrite an old run's record.
            // Only when NEITHER snapshot exists at all (the task itself has
            // since been deleted from the live process, so there is nothing
            // else to snapshot from) does this fall through to the live
            // task's CURRENT category, and only then to `null`.
            //
            // `e.get('phase')`, not `e.phase`: EntrySchema has never
            // declared that path (only OpsProcess.TaskSchema kept it,
            // deprecated), so Mongoose's strict-mode document proxy hides it
            // from direct property access even though the raw value is
            // still on disk — `.get()` is what actually reaches it (same
            // reason migrate-ops-categories.js reads raw documents at all).
            // `e.get?.(...) ?? e.phase` degrades to plain property access
            // instead of throwing if `entries` is ever produced from a
            // `.lean()` query in the future, where subdocuments have no
            // `.get` method at all.
            const category = e.category || (e.get?.('phase') ?? e.phase) || liveTask?.category || null;
            const categoryLabel =
              e.categoryLabel ||
              process?.categories?.find((c) => c.key === category)?.label ||
              category;
            return {
              taskId: String(e.taskId), label: e.label, category, categoryLabel, proof: e.proof,
              // 'HH:mm' the section is due by ('' = no deadline). The staff app's team board reads it for "overdue".
              dueBy: process?.categories?.find((c) => c.key === category)?.dueBy || '',
              assignee: e.assignee || null, status: e.status, auto: e.auto,
              // Task-7 review, Important 2: without this, a still-PENDING
              // system-fed task (autoSource set on the task, but the signal
              // hasn't fired yet — `auto` stays false until it does) arrives
              // indistinguishable from an ordinary hand-tickable one. The
              // client needs this to withhold the tick button; `tickEntry`
              // already refuses the same task server-side via
              // `task.autoSource`. Falls back to the LIVE task's autoSource
              // (round 3) only when the entry's own snapshot has none.
              autoSource: e.autoSource || liveTask?.autoSource || null,
              doneByName: e.doneByName || '', doneAt: e.doneAt || null,
              note: e.note || '', photoUrl: entryPhotos(e)[0] || '',
              photoUrls: entryPhotos(e),
              // Whether the CALLER may undo this tick right now (9T-23) — the
              // same rule `undoEntry` enforces, so the client never offers a
              // button the server will refuse.
              canUndo: undoProblem(r, e, req.user) === null,
            };
          }),
        };
      }),
    });
  } catch (err) { next(err); }
}

export async function tickEntry(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    // Controller-level tenant check (task-5 review, finding B) — see
    // getToday's identical comment. Checked before the DB round-trip below,
    // not after: a caller whose own outlet differs from the URL should never
    // reach a query at all, cross-tenant run or not.
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });

    // restaurantId in the FILTER: another outlet's run must miss, not
    // match-then-fail. Kept alongside the check above, not replaced by it —
    // this is what stops a caller whose OWN outlet matches the URL from
    // reaching a run that, despite the URL, actually belongs to someone else.
    const run = await OpsRun.findOne({ _id: req.params.runId, restaurantId });
    if (!run) return res.status(404).json({ error: 'Run not found.' });

    const entry = run.entries.find((e) => String(e.taskId) === String(req.params.taskId));
    if (!entry) return res.status(404).json({ error: 'Task not found on this run.' });

    // Only the assignee ticks (Staff App): a cashier must not tick the
    // kitchen's boxes. Owner, manager and supervisor run the floor and may tick
    // any. An entry that names nobody keeps today's behaviour: anyone with Ops
    // access may tick it.
    const role = req.user?.role;
    const runsTheFloor = role === 'owner' || role === 'manager' || role === 'supervisor';
    if (!runsTheFloor && !isUnassigned(entry.assignee) && !assignedToUser(entry.assignee, req.user)) {
      return res.status(403).json({ error: "This isn't assigned to you" });
    }

    // An auto-satisfied task is never hand-tickable. If a human can tick it
    // anyway, the signal is decoration and the record stops meaning anything.
    const process = await OpsProcess.findOne({ _id: run.processId, restaurantId }).select('tasks').lean();
    const task = (process?.tasks || []).find((t) => String(t._id) === String(entry.taskId));
    if (task?.autoSource) {
      return res.status(400).json({ error: 'This task is completed by the system, not by hand.' });
    }

    const note = String(req.body?.note || '').trim();
    const photos = requestPhotos(req.body);
    if (entry.proof === 'note' && !note) return res.status(400).json({ error: 'This task needs a note.' });
    if (entry.proof === 'photo' && !photos.length) return res.status(400).json({ error: 'This task needs a photo.' });
    if (photos.length > MAX_ENTRY_PHOTOS) {
      return res.status(400).json({ error: `At most ${MAX_ENTRY_PHOTOS} photos per task.` });
    }

    entry.status = 'done';
    entry.doneBy = req.user?.id || null;
    entry.doneByName = await resolveActorName(req);
    entry.doneAt = new Date();
    entry.note = note;
    // Both shapes, always in step: photoUrl is the first of photoUrls.
    entry.photoUrl = photos[0] || '';
    entry.photoUrls = photos;
    entry.auto = false;
    await run.save();

    res.json({
      ok: true,
      entry: {
        taskId: String(entry.taskId), status: entry.status, doneByName: entry.doneByName, doneAt: entry.doneAt,
        photoUrl: entry.photoUrl, photoUrls: photos, canUndo: true,
      },
    });
  } catch (err) { next(err); }
}

/**
 * Why this caller may NOT undo this entry right now, or null when they may
 * (9T-23 — "I ticked the wrong box / attached the wrong photo").
 *
 *   - Only a done, hand-ticked entry. A system-fed one was never a person's
 *     tick to take back, and undoing it would just be re-fired by the signal.
 *   - Only on today's run (IST). An ops log that can be rewritten after the
 *     day is over is worse than none — the Report tab counts yesterday's
 *     pending entries as missed, and a later undo would quietly turn a
 *     completed day into a missed one (or cover for one).
 *   - Only the person who ticked it, or an owner/manager. A cashier must not
 *     be able to erase a colleague's completed work.
 */
export function undoProblem(run, entry, user) {
  if (!entry || entry.status !== 'done') return 'This task is not done.';
  if (entry.auto || entry.autoSource) return 'This task is completed by the system, not by hand.';
  if (String(run?.date) !== todayIST()) return "Only today's checklist can be changed.";
  const role = user?.role;
  const isManager = role === 'owner' || role === 'manager';
  const isDoer = entry.doneBy != null && user?.id != null && String(entry.doneBy) === String(user.id);
  if (!isManager && !isDoer) return 'Only the person who did this, or a manager, can undo it.';
  return null;
}

/**
 * Put a done entry back to pending, clearing its note and photos, so it can
 * be done again properly. Same gate chain as ticking (see ops.routes.js).
 */
export async function undoEntry(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });

    const run = await OpsRun.findOne({ _id: req.params.runId, restaurantId });
    if (!run) return res.status(404).json({ error: 'Run not found.' });
    const entry = run.entries.find((e) => String(e.taskId) === String(req.params.taskId));
    if (!entry) return res.status(404).json({ error: 'Task not found on this run.' });

    const problem = undoProblem(run, entry, req.user);
    if (problem) {
      const status = problem.startsWith('Only the person') ? 403 : 400;
      return res.status(status).json({ error: problem });
    }

    entry.status = 'pending';
    entry.doneBy = null;
    entry.doneByName = '';
    entry.doneAt = null;
    entry.note = '';
    entry.photoUrl = '';
    entry.photoUrls = [];
    entry.auto = false;
    await run.save();

    res.json({ ok: true, entry: { taskId: String(entry.taskId), status: entry.status } });
  } catch (err) { next(err); }
}

/** Same shape as expenses' uploadReceipt — multer memory storage upstream. */
export async function uploadOpsPhoto(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = ALLOWED_PHOTO_TYPES[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Unsupported file type' });
    const key = `ops-photos/${restaurantId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    let url;
    try {
      url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw e;
    }
    res.status(201).json({ url });
  } catch (err) { next(err); }
}
