import mongoose from 'mongoose';
import OpsProcess from '../models/OpsProcess.js';
import { MAX_CATEGORIES } from '../services/opsCategory.service.js';

/** The outlet from the PATH, never the body. */
function outletId(req) {
  return String(req.params.restaurantId);
}

/**
 * These controllers are exercised directly by unit tests (no Express, no
 * route middleware in front of them), and may end up called from other
 * programmatic contexts later — so a malformed id must not depend on a route
 * guard elsewhere. See the DEVIATION note in ops.routes.js: the brief's
 * `router.use(validateObjectId(...))` was a documented no-op, so this check
 * is what actually stands between a bad id and an unhandled Mongoose
 * CastError, both here and (redundantly, but genuinely) at the route layer.
 */
function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

/**
 * SECURITY FIX beyond the brief (see task-4-report.md): the brief's routes
 * file gated these on bare `authenticate`, with no check that the caller's
 * own outlet is the one named in the URL. Every other restaurant-scoped
 * controller in this codebase enforces that match explicitly (e.g.
 * `assertRestaurantMatch` in menu.controller.js, `assertRestaurantAccess` in
 * offer.controller.js/banner.controller.js/googleBusiness.controller.js) —
 * `requireRestaurantRole` only checks that `req.user.restaurantId` is
 * present, never that it equals `req.params.restaurantId`. Without this, any
 * authenticated staff member from outlet A could read or write outlet B's
 * processes just by putting B's id in the URL, as long as B has the ops flag
 * on. The existing "restaurantId in the body cannot redirect the write" and
 * "another outlet's process cannot be updated or deleted" tests do not catch
 * this: both call the controller with `params.restaurantId` and
 * `user.restaurantId` already equal to RID, so neither exercises a caller
 * whose own outlet differs from the one in the URL.
 *
 * UPDATE (task-4 review, finding A): the primary enforcement of this now
 * lives one layer up, as `requireOutletMatch` in `ops.routes.js`, mounted in
 * every route's gate so a route added later (Tasks 5/6) inherits it whether
 * or not its controller remembers to call this function. The check stays
 * here too, deliberately: `opsProcess.controller.test.js` calls these
 * exports directly, with no Express and no route chain, so this is what
 * makes the guarantee testable — and what protects any future caller of
 * these functions that isn't the Express router (a script, another service).
 * Returns `false` (refuse) when `req.user.restaurantId` is null or absent,
 * not just when it mismatches — a session with no outlet at all must not
 * read as "matches everything" (finding E).
 *
 * EXPORTED (task-5 review, finding B): `opsRun.controller.js`'s `getToday`
 * and `tickEntry` had no controller-level tenant check at all — unlike this
 * file, they relied solely on the route chain's `requireOutletMatch`. That
 * left a future reordering of the gate (or a caller of these exports outside
 * Express entirely) able to silently reopen the exact IDOR this function
 * exists to close. Reused here rather than copied a third time, so there is
 * one implementation of "does the caller own this outlet" for the whole
 * `ops` feature, not two that could drift apart.
 */
export function ownsRestaurant(req) {
  return req.user?.restaurantId != null && String(req.user.restaurantId) === String(req.params.restaurantId);
}

/** Same pattern as CategorySchema.dueBy (models/OpsProcess.js). */
const DUE_BY_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Every task must point at a category this process actually has.
 *
 * Categories and tasks are both replaced wholesale, so the builder can send a
 * category list that no longer contains a key some task still uses. Left
 * alone, that task would disappear from the staff screen with no error
 * anywhere — the silent-data-loss failure this feature has hit twice already.
 * Refusing here makes it unreachable through the API — NOT literally
 * unrepresentable: `migrate-ops-categories.js` writes `tasks.$.category`
 * with the raw MongoDB driver, bypassing this (and every other
 * Mongoose-layer) guard entirely, on purpose (see its own docblock).
 */
function categoryProblem(doc) {
  const cats = doc.categories || [];
  if (cats.length === 0) return 'A process needs at least one section.';
  if (cats.length > MAX_CATEGORIES) return `A process can have at most ${MAX_CATEGORIES} sections.`;

  // Same reasoning as a blank TASK label (OpsBuilder.jsx's client-side
  // pre-check, task-8 review round 2, Minor 9) — without this, CategorySchema's
  // own `required: true` on `label` still refuses the save (see the empirical
  // check in this branch's report: `trim: true` reduces a whitespace-only
  // label to `''` before Mongoose's required check runs, so it fails there
  // too), but only via `doc.validate()`'s raw message: `"OpsProcess
  // validation failed: categories.0.label: Path \`label\` is required."` —
  // meaningless to an owner who has never seen a Mongoose path in their life,
  // and (unlike this function's other messages) names no section by position.
  const blankLabelIndex = cats.findIndex((c) => !c.label || !String(c.label).trim());
  if (blankLabelIndex !== -1) return `Section ${blankLabelIndex + 1} needs a name before this can be saved.`;

  // A bad due-by would otherwise fail in `doc.validate()` with Mongoose's raw
  // "categories.0.dueBy: Path `dueBy` is invalid" text. '' = no deadline.
  if (cats.some((c) => c.dueBy && !DUE_BY_RE.test(c.dueBy))) return 'Use a time like 09:30';

  const keys = cats.map((c) => c.key);
  if (new Set(keys).size !== keys.length) return 'Two sections cannot share a key.';

  const known = new Set(keys);
  let missing = 0;
  const orphaned = new Map();
  for (const t of doc.tasks || []) {
    // A task with literally no category is a DIFFERENT problem from one
    // pointing at a category that just isn't in THIS list. `doc.validate()`
    // would have said "Path `category` is required" — but this function runs
    // BEFORE `validate()` and shadows it (migrate-ops-categories.js's DEPLOY
    // ORDERING note), so left folded into the orphan branch below, an unset
    // category rendered as the literal string `"undefined"` in the message.
    if (!t.category) { missing += 1; continue; }
    if (!known.has(t.category)) orphaned.set(t.category, (orphaned.get(t.category) || 0) + 1);
  }
  if (missing) return `${missing} task${missing === 1 ? ' has' : 's have'} no section set.`;
  if (orphaned.size) {
    // Every orphaned section named, not just the first — otherwise the
    // caller fixes one, resubmits, and discovers the next.
    const parts = [...orphaned.entries()].map(
      ([key, count]) => `${count} task${count === 1 ? '' : 's'} in the "${key}" section`,
    );
    // Never claims something was "deleted" — createProcess can hit this on a
    // brand-new process where nothing was ever deleted; only updateProcess
    // dropping an occupied category actually deletes anything.
    const noun = orphaned.size === 1 ? 'that section isn\'t' : 'those sections aren\'t';
    return `${parts.join('; ')} — ${noun} in this list. Move the tasks first, or bring the section back.`;
  }
  return null;
}

export async function listProcesses(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId)) return res.status(400).json({ error: 'Invalid restaurantId' });
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    // NOT `.lean()`: `categories` carries a schema-level DEFAULT
    // (OpsProcess.js), which only applies during Mongoose hydration — a
    // pre-migration document has no `categories` field on disk at all, and
    // `.lean()` returns the raw driver document with nothing to fill it in,
    // so the builder would receive `categories: undefined` for exactly the
    // documents this feature's own migration exists to backfill. Hydrating
    // (then `.toObject()` for the wire) is what actually seeds the three
    // defaults for a document that hasn't been through
    // migrate-ops-categories.js yet.
    const processes = await OpsProcess.find({ restaurantId: outletId(req) }).sort({ name: 1 });
    res.json({ processes: processes.map((p) => p.toObject()) });
  } catch (err) { next(err); }
}

export async function createProcess(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId)) return res.status(400).json({ error: 'Invalid restaurantId' });
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    const { name, tasks, categories, isActive } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'A name is required.' });
    // restaurantId comes from the path. Reading it from the body would let a
    // caller write a process into another outlet.
    const doc = new OpsProcess({
      restaurantId: outletId(req),
      name: String(name).trim(),
      isActive: isActive !== false,
      tasks: Array.isArray(tasks) ? tasks : [],
    });
    // Categories are replaced wholesale, same as tasks. A caller that omits
    // the field entirely gets the schema's own DEFAULT_CATEGORIES rather than
    // an explicit empty list.
    if (Array.isArray(categories)) doc.categories = categories;

    const problem = categoryProblem(doc);
    if (problem) return res.status(400).json({ error: problem });

    try { await doc.validate(); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    await doc.save();
    res.status(201).json({ process: doc.toObject() });
  } catch (err) { next(err); }
}

export async function updateProcess(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId) || !isValidId(req.params.pid)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    const doc = await OpsProcess.findOne({ _id: req.params.pid, restaurantId: outletId(req) });
    if (!doc) return res.status(404).json({ error: 'Process not found.' });

    const { name, tasks, categories, isActive } = req.body || {};
    if (name !== undefined) doc.name = String(name).trim();
    if (isActive !== undefined) doc.isActive = !!isActive;
    // Categories and tasks are both replaced wholesale — the builder always
    // sends the full list of each, and a partial merge would make "I deleted
    // a row" indistinguishable from "I did not send that row".
    if (Array.isArray(categories)) doc.categories = categories;
    if (Array.isArray(tasks)) doc.tasks = tasks;

    const problem = categoryProblem(doc);
    if (problem) return res.status(400).json({ error: problem });

    try { await doc.validate(); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    await doc.save();
    res.json({ process: doc.toObject() });
  } catch (err) { next(err); }
}

export async function deleteProcess(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId) || !isValidId(req.params.pid)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    const doc = await OpsProcess.findOneAndDelete({ _id: req.params.pid, restaurantId: outletId(req) });
    if (!doc) return res.status(404).json({ error: 'Process not found.' });
    res.json({ ok: true, id: String(doc._id) });
  } catch (err) { next(err); }
}
