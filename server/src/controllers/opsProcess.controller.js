import mongoose from 'mongoose';
import OpsProcess from '../models/OpsProcess.js';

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

export async function listProcesses(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId)) return res.status(400).json({ error: 'Invalid restaurantId' });
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    const processes = await OpsProcess.find({ restaurantId: outletId(req) }).sort({ name: 1 }).lean();
    res.json({ processes });
  } catch (err) { next(err); }
}

export async function createProcess(req, res, next) {
  try {
    if (!isValidId(req.params.restaurantId)) return res.status(400).json({ error: 'Invalid restaurantId' });
    if (!ownsRestaurant(req)) return res.status(403).json({ error: 'Forbidden' });
    const { name, tasks, isActive } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'A name is required.' });
    // restaurantId comes from the path. Reading it from the body would let a
    // caller write a process into another outlet.
    const doc = new OpsProcess({
      restaurantId: outletId(req),
      name: String(name).trim(),
      isActive: isActive !== false,
      tasks: Array.isArray(tasks) ? tasks : [],
    });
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

    const { name, tasks, isActive } = req.body || {};
    if (name !== undefined) doc.name = String(name).trim();
    if (isActive !== undefined) doc.isActive = !!isActive;
    // Tasks are replaced wholesale — the builder always sends the full list,
    // and a partial merge would make "I deleted a row" indistinguishable from
    // "I did not send that row".
    if (Array.isArray(tasks)) doc.tasks = tasks;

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
