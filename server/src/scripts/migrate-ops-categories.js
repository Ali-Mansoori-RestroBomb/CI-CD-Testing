/**
 * Pre-migration a task carried `phase: 'opening'|'during'|'closing'`. Now it
 * carries `category`, a key into its process's own `categories[]`.
 *
 * The three defaults deliberately reuse the old enum's values as their keys,
 * so this is mostly a rename plus a seed — no value mapping table for the
 * common case. A `phase` value outside the three known ones (or a task/entry
 * with neither `category` nor a recognisable `phase`) falls back to
 * `'during'`; `unknownPhaseFallbacks` in the return value counts how many
 * times that happened, so an operator running this against real data learns
 * it happened instead of it being silently absorbed.
 *
 * DEPLOY ORDERING: this is true only for OpsRun, not OpsProcess.
 * `EntrySchema.category`/`categoryLabel` (OpsRun.js) are OPTIONAL on
 * purpose — that IS what lets a run with legacy entries keep validating, so
 * `tickEntry`'s whole-document `run.save()` doesn't 500 on one in the window
 * between this code deploying and this script actually running. But
 * `TaskSchema.category` (OpsProcess.js) is still `required: true` — only
 * `TaskSchema.phase` is optional there, and that merely lets `buildEntries`
 * fall back to reading the raw legacy value, not lets a legacy task pass
 * validation. Hydrating and re-saving an unmigrated process (e.g.
 * `updateProcess` renaming it, or flipping `isActive`, on a request that
 * doesn't resend the full `tasks` array) still 400s until this script has
 * actually run against that restaurant — but as of task 3, NOT via a
 * ValidationError from `doc.validate()`. `categoryProblem`
 * (`opsProcess.controller.js`) runs BEFORE `validate()` and shadows it, so
 * an unmigrated task (`category` unset, only the legacy `phase`) is caught
 * there first: `"1 task has no section set."`, not Mongoose's `"Path
 * category is required."`. Same outcome (400, nothing saved), different
 * mechanism and a friendlier message — this script is still what actually
 * clears it. Do not make `EntrySchema.category`/`categoryLabel` required
 * again without re-running this script first (and finding
 * `unknownPhaseFallbacks === 0` and a second no-op run after that);
 * `TaskSchema.category` was never safe to leave unmigrated in the first
 * place, so there is no equivalent "don't do this yet" window to guard for
 * OpsProcess.
 *
 * IDEMPOTENT AND SAFE TO RE-RUN WHILE THE APP IS LIVE:
 * - Selection is `$elemMatch`-based ("does `tasks`/`entries` still CONTAIN an
 *   element that needs work"), not a document-level flag. An empty array
 *   never `$elemMatch`es, so a task-less process or an entry-less run (both
 *   routine, not just possible) converge on the first pass instead of
 *   matching forever. A half-migrated document — one element done, one not,
 *   the shape a crash mid-run leaves behind — is still picked up rather than
 *   silently skipped, which a document-level "does the FIRST element have
 *   this field" check would miss.
 * - Every write targets ONE array element via a query-matched positional
 *   operator (`tasks.$` / `entries.$`), re-filtered on that element's own id
 *   AND "still needs work" at write time — not trusted from the earlier
 *   read — and `$set`s only the new field(s), never the whole array. A
 *   concurrent tick landing between this script's read and write touches a
 *   different field (`status`/`doneByName`) on the same element and is never
 *   overwritten, because this script's own write never mentions those paths.
 *
 * Raw driver throughout — the Mongoose schema would strip an undeclared
 * legacy field on read before this script could ever see it (this is also
 * why `phase` stays declared, if optional, per the deploy-ordering note
 * above).
 *
 *   node src/scripts/migrate-ops-categories.js               # against MONGODB_URI
 *   node src/scripts/migrate-ops-categories.js --dry-run      # report only, no writes
 *   USE_DEV_DB=1 node src/scripts/migrate-ops-categories.js
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { DEFAULT_CATEGORIES } from '../services/opsCategory.service.js';

// A Map, not a plain object: `LABEL_FOR['toString']` on a plain object walks
// the prototype chain to Object.prototype's real (function-valued) toString,
// which is truthy — so a garbage `phase: 'toString'` would have been
// mistaken for a known category, and the function value would then be
// silently dropped by the BSON driver on write, leaving an entry that could
// never converge. A Map has no inherited keys to collide with.
const LABEL_FOR = new Map(DEFAULT_CATEGORIES.map((c) => [c.key, c.label]));

/** The category key one legacy task/entry resolves to, and whether that was
 *  a fallback (i.e. neither an existing `category` nor a recognised `phase`
 *  was available) worth counting for the operator. */
function resolveKey(existingCategory, phase) {
  if (existingCategory) return { key: existingCategory, fellBack: false };
  if (phase && LABEL_FOR.has(phase)) return { key: phase, fellBack: false };
  return { key: 'during', fellBack: true };
}

export async function migrate({ dryRun = false } = {}) {
  const db = mongoose.connection.db;
  let processes = 0;
  let runs = 0;
  let unknownPhaseFallbacks = 0;

  const processCursor = db.collection('opsprocesses').find({
    $or: [
      { categories: { $exists: false } },
      { tasks: { $elemMatch: { category: { $exists: false } } } },
    ],
  });
  for await (const p of processCursor) {
    let touched = false;

    if (!p.categories) {
      touched = true;
      if (!dryRun) {
        // Guarded on `categories` still missing AT WRITE TIME, not trusted
        // from the read above — a no-op, not a clobber, if something else
        // set it in between.
        await db.collection('opsprocesses').updateOne(
          { _id: p._id, categories: { $exists: false } },
          { $set: { categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })) } },
        );
      }
    }

    const staleTasks = (p.tasks || []).filter((t) => t.category === undefined);
    for (const t of staleTasks) {
      touched = true;
      const { key, fellBack } = resolveKey(t.category, t.phase);
      if (fellBack) unknownPhaseFallbacks += 1;
      if (!dryRun) {
        await db.collection('opsprocesses').updateOne(
          { _id: p._id, tasks: { $elemMatch: { _id: t._id, category: { $exists: false } } } },
          { $set: { 'tasks.$.category': key }, $unset: { 'tasks.$.phase': '' } },
        );
      }
    }

    if (touched) processes += 1;
  }

  const runCursor = db.collection('opsruns').find({
    entries: { $elemMatch: { categoryLabel: { $exists: false } } },
  });
  for await (const r of runCursor) {
    const staleEntries = (r.entries || []).filter((e) => e.categoryLabel === undefined);
    if (!staleEntries.length) continue;

    for (const e of staleEntries) {
      const { key, fellBack } = resolveKey(e.category, e.phase);
      if (fellBack) unknownPhaseFallbacks += 1;
      const label = LABEL_FOR.get(key) || key;
      if (!dryRun) {
        await db.collection('opsruns').updateOne(
          { _id: r._id, entries: { $elemMatch: { taskId: e.taskId, categoryLabel: { $exists: false } } } },
          { $set: { 'entries.$.category': key, 'entries.$.categoryLabel': label }, $unset: { 'entries.$.phase': '' } },
        );
      }
    }
    runs += 1;
  }

  return { processes, runs, unknownPhaseFallbacks };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dryRun = process.argv.includes('--dry-run');
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  await mongoose.connect(uri);
  console.log(`db: ${mongoose.connection.name}${dryRun ? ' (dry run — no writes)' : ''}`);
  const res = await migrate({ dryRun });
  console.log(`migrated ${res.processes} process(es), ${res.runs} run(s)`);
  if (res.unknownPhaseFallbacks > 0) {
    console.log(
      `WARNING: ${res.unknownPhaseFallbacks} task/entry(ies) had no usable category or phase and were ` +
      `filed under "During the day" — check them by hand.`,
    );
  }
  await mongoose.disconnect();
}
