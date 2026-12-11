import express from 'express';
import multer from 'multer';
import Restaurant from '../models/Restaurant.js';
import { requireOwnerOrManager, requireRestaurantOwner, requireOpsAccess } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
// Named `processCtrl`, not `process` — the brief's `import * as process`
// shadows Node's global `process` object for the whole module scope. Harmless
// today (nothing here reads `process.env`), but a footgun for whoever edits
// this file next.
import * as processCtrl from '../controllers/opsProcess.controller.js';
import * as run from '../controllers/opsRun.controller.js';
import * as taskTpl from '../controllers/opsTaskTemplate.controller.js';
import * as task from '../controllers/opsTask.controller.js';
import * as report from '../controllers/opsReport.controller.js';
import * as award from '../controllers/opsAward.controller.js';
import * as incentives from '../controllers/opsIncentives.controller.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

/**
 * Per-store opt-in. 404 rather than 403: a store without the flag should look
 * like the feature does not exist, not like it exists and is refused.
 *
 * Must run AFTER `requireOutletMatch` (finding D, task-4 review). This reads
 * the TARGET outlet's own flag state, so a caller who does not belong to that
 * outlet must be refused before this ever runs — otherwise the 404-vs-403
 * split becomes an oracle: a cross-tenant caller could tell whether another
 * store has ops enabled just from the status code they get back.
 */
export async function requireOpsFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.ops').lean();
    if (!r?.flags?.ops) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

/**
 * Second per-store opt-in, stacked on `flags.ops`: incentives and penalties.
 * 404 for the same reason as above, and it must run after `requireOutletMatch`
 * for the same oracle reason (finding D).
 */
export async function requireOpsIncentivesFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.opsIncentives').lean();
    if (!r?.flags?.opsIncentives) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

/**
 * The caller's OWN outlet (from their JWT, `req.user.restaurantId`) must be
 * the one named in the URL.
 *
 * Findings A + C + D from the task-4 review, all the same root cause: the
 * original gate was `[authenticate, requireOpsFlag]`, composed by hand rather
 * than reusing what the rest of the codebase already has for this. Three
 * things were missing as a result:
 *   - a role gate (any authenticated staff member, cashier included, could
 *     hit these — fixed below by using `requireOwnerOrManager`, the
 *     pre-composed export every other owner/manager-only route file uses,
 *     rather than assembling a bespoke one);
 *   - this outlet-match check, hoisted here from `opsProcess.controller.js`'s
 *     `ownsRestaurant` so a route added later (Tasks 5/6 add `/ops/runs/...`
 *     and `/ops/today` to this same file) inherits it BY CONSTRUCTION — a
 *     controller that forgets to call `ownsRestaurant` is an IDOR again, a
 *     route added to `buildGate` below cannot forget it;
 *   - the ordering in finding D — see `requireOpsFlag`'s docblock.
 *
 * `opsProcess.controller.js` keeps its own `ownsRestaurant` check too. That
 * is deliberate, not leftover: `opsProcess.controller.test.js` calls these
 * controllers directly, with no Express and no route chain in front of them,
 * so the controller-level check is what makes that check testable at all.
 * This middleware is what makes it true for real traffic regardless of
 * whether any given controller remembered to check.
 */
export function requireOutletMatch(req, res, next) {
  if (req.user?.restaurantId == null || String(req.user.restaurantId) !== String(req.params.restaurantId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

/**
 * DEVIATION from the brief: the brief mounted this pathlessly —
 * `router.use(validateObjectId('restaurantId', 'pid'))` — which is a
 * documented no-op. A pathless `router.use` middleware runs before Express
 * has matched any route pattern below it, so `req.params` is still `{}` at
 * that point regardless of what the eventual URL contains; the check inside
 * silently short-circuits on every request. A guard that provably cannot
 * fire is worse than no guard — the next reader believes ids are validated
 * here when they never were.
 *
 * Attached per-route instead, so it runs after Express has matched
 * `:restaurantId`/`:pid` and genuinely validates them — before
 * `requireOutletMatch` and `requireOpsFlag`'s own `findById` (which would
 * otherwise CastError on a malformed id) and before the controller. Nothing
 * about tenancy depends on this either way: every controller query already
 * scopes by `restaurantId` in its filter (see opsProcess.controller.js), and
 * that layer also guards against a malformed id independently, since it is
 * unit-tested by calling the controllers directly, bypassing this router
 * entirely.
 */

/**
 * Every `/ops/processes` route, built from the pieces above. `idParams` picks
 * which path params `validateObjectId` checks — `restaurantId` alone for the
 * collection routes, plus `pid` for the single-process ones.
 *
 * Order is load-bearing (finding D): role/tenant identity first
 * (`requireOwnerOrManager`), then id shape, then outlet match, then the
 * flag check that reads the TARGET outlet's own state last of all.
 */
function buildGate(...idParams) {
  return [...requireOwnerOrManager, validateObjectId(...idParams), requireOutletMatch, requireOpsFlag];
}

/**
 * Same chain, same order, as `buildGate` — but with `requireOpsAccess` in
 * place of `requireOwnerOrManager`.
 *
 * Designing a process (above) is owner/manager work; DOING today's checklist
 * is not — the cashier, kitchen and captain all tick tasks, so the routes
 * below (Tasks 5/6) need every role a task can be assigned to, not just the
 * two that can build one. `requireOutletMatch` and `requireOpsFlag` stay
 * exactly as strict either way: widening who may tick a box never widens
 * which outlet's boxes they may tick, or whether the outlet has ops at all.
 */
function buildAccessGate(...idParams) {
  return [...requireOpsAccess, validateObjectId(...idParams), requireOutletMatch, requireOpsFlag];
}

router.get('/:restaurantId/ops/processes', ...buildGate('restaurantId'), processCtrl.listProcesses);
router.post('/:restaurantId/ops/processes', ...buildGate('restaurantId'), processCtrl.createProcess);
router.patch('/:restaurantId/ops/processes/:pid', ...buildGate('restaurantId', 'pid'), processCtrl.updateProcess);
router.delete('/:restaurantId/ops/processes/:pid', ...buildGate('restaurantId', 'pid'), processCtrl.deleteProcess);

/**
 * Recurring standards. Designing one is owner/manager work, same as designing
 * a process — so `buildGate`, not `buildAccessGate`.
 */
router.get('/:restaurantId/ops/task-templates', ...buildGate('restaurantId'), taskTpl.listTemplates);
router.post('/:restaurantId/ops/task-templates', ...buildGate('restaurantId'), taskTpl.createTemplate);
router.patch('/:restaurantId/ops/task-templates/:tplId', ...buildGate('restaurantId', 'tplId'), taskTpl.updateTemplate);
router.delete('/:restaurantId/ops/task-templates/:tplId', ...buildGate('restaurantId', 'tplId'), taskTpl.deleteTemplate);

/**
 * Jobs. Creating and reviewing are owner/manager work; LISTING and SUBMITTING
 * are not — the cashier, kitchen and captain all hand in their own work, so
 * those two take the wider gate, exactly as ticking today's checklist does.
 */
router.get('/:restaurantId/ops/tasks', ...buildAccessGate('restaurantId'), task.listTasks);
router.post('/:restaurantId/ops/tasks', ...buildGate('restaurantId'), task.createTask);
router.patch('/:restaurantId/ops/tasks/:taskId', ...buildGate('restaurantId', 'taskId'), task.updateTask);
router.post('/:restaurantId/ops/tasks/:taskId/submit', ...buildAccessGate('restaurantId', 'taskId'), task.submitTask);
router.post('/:restaurantId/ops/tasks/:taskId/review', ...buildGate('restaurantId', 'taskId'), task.reviewTask);

/**
 * The Report tab. Owner/manager only — a cashier has no business reading the
 * whole outlet's completion rates, and the per-person view names colleagues.
 */
router.get('/:restaurantId/ops/report', ...buildGate('restaurantId'), report.getReport);

/**
 * Recorded recognition. Owner/manager only — giving and taking back an award
 * is their call, and the list names colleagues.
 */
router.get('/:restaurantId/ops/awards', ...buildGate('restaurantId'), award.listAwards);
router.post('/:restaurantId/ops/awards', ...buildGate('restaurantId'), award.createAward);
router.delete('/:restaurantId/ops/awards/:awardId', ...buildGate('restaurantId', 'awardId'), award.deleteAward);

/**
 * Incentive rules and cases. Reading and deciding are owner/manager; writing
 * rules and reversing a case are the OWNER's alone (`requireRestaurantOwner`
 * also refuses a custom role, which `requireOwnerOrManager` would let through
 * to its module ticks). Same order as buildGate: identity, id shape, outlet
 * match, then the flags that read the target outlet's own state.
 */
function incentivesGate(roleGate, ...idParams) {
  return [...roleGate, validateObjectId(...idParams), requireOutletMatch, requireOpsFlag, requireOpsIncentivesFlag];
}
router.get('/:restaurantId/ops/rules', ...incentivesGate(requireOwnerOrManager, 'restaurantId'), incentives.listRules);
router.post('/:restaurantId/ops/rules', ...incentivesGate(requireRestaurantOwner, 'restaurantId'), incentives.createRule);
router.patch('/:restaurantId/ops/rules/:ruleId', ...incentivesGate(requireRestaurantOwner, 'restaurantId', 'ruleId'), incentives.updateRule);
router.get('/:restaurantId/ops/cases', ...incentivesGate(requireOwnerOrManager, 'restaurantId'), incentives.requireOwnerOrManagerRole, incentives.listCases);
router.get('/:restaurantId/ops/people', ...incentivesGate(requireOwnerOrManager, 'restaurantId'), incentives.requireOwnerOrManagerRole, incentives.listPeople(false));
router.get('/:restaurantId/ops/people.csv', ...incentivesGate(requireOwnerOrManager, 'restaurantId'), incentives.requireOwnerOrManagerRole, incentives.listPeople(true));
router.post('/:restaurantId/ops/cases/:caseId/decide', ...incentivesGate(requireOwnerOrManager, 'restaurantId', 'caseId'), incentives.requireOwnerOrManagerRole, incentives.decide);
router.post('/:restaurantId/ops/cases/:caseId/reverse', ...incentivesGate(requireRestaurantOwner, 'restaurantId', 'caseId'), incentives.reverse);

router.get('/:restaurantId/ops/today', ...buildAccessGate('restaurantId'), run.getToday);
router.post(
  '/:restaurantId/ops/runs/:runId/entries/:taskId',
  ...buildAccessGate('restaurantId', 'runId', 'taskId'),
  run.tickEntry,
);
// Undo a tick (9T-23). POST, not DELETE, so it sits under exactly the same
// module-permission verb as ticking — whoever may tick may ask to undo; the
// controller's `undoProblem` then narrows it to the doer or a manager, today only.
router.post(
  '/:restaurantId/ops/runs/:runId/entries/:taskId/undo',
  ...buildAccessGate('restaurantId', 'runId', 'taskId'),
  run.undoEntry,
);
router.post(
  '/:restaurantId/ops/photo',
  ...buildAccessGate('restaurantId'),
  (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (err) return next(err);
    next();
  }),
  run.uploadOpsPhoto,
);

export default router;
