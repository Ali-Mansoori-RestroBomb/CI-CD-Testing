/**
 * Raise (or clear) a store's table cap — `Restaurant.plan.tableLimitOverride`.
 *
 * Written because the cap that actually applies is rarely the one the plan
 * advertises. `getTableLimit()` resolves in this order:
 *
 *   1. plan.tableLimitOverride   — if set and > 0, WINS outright
 *   2. plan.trialTableLimit      — if plan.trialEndsAt is still in the future
 *                                  (defaults to 2 when the field is absent)
 *   3. the tier's own tableLimit — custom/starter 15, growth+ unlimited
 *
 * Step 2 is the trap. Any store still inside its trial window is capped at 2
 * tables no matter how generous its tier is, and an onboarding script that
 * seeded more tables than that leaves the store already OVER its own cap — the
 * owner then cannot add a single spot, because `create` checks
 * `currentCount >= tableLimit` before inserting. Setting the override is the
 * surgical fix: it takes precedence over the trial without touching one billing
 * date.
 *
 *   node src/scripts/set-table-limit.js                          # show every store's effective cap
 *   node src/scripts/set-table-limit.js "Take and Treat"         # inspect one store
 *   node src/scripts/set-table-limit.js "Take and Treat" 100     # dry run
 *   node src/scripts/set-table-limit.js "Take and Treat" 100 --apply
 *   node src/scripts/set-table-limit.js "Take and Treat" clear --apply   # back to plan/trial rules
 *
 * Store matching is a case-insensitive substring of the name, and a value is
 * only written when it actually differs. Refuses to match more than one store —
 * a table cap is not something to change across stores by accident.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { getTableLimit } from '../config/plans.js';

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const [nameArg, valueArg] = argv.filter((a) => a !== '--apply');

/** Where a store's effective cap actually comes from — the reason, not just the number. */
function capSource(r) {
  const o = r.plan?.tableLimitOverride;
  if (o != null && Number(o) > 0) return `override (${o})`;
  const t = r.plan?.trialEndsAt;
  if (t && new Date(t) > new Date()) {
    return `TRIAL until ${new Date(t).toISOString().slice(0, 10)} → ${r.plan?.trialTableLimit ?? 2}`;
  }
  return `tier "${r.plan?.tier}"`;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);

  // ── no store named: survey every store whose cap is binding ──
  if (!nameArg) {
    const all = await Restaurant.find({}, { name: 1, plan: 1 }).lean();
    const counts = await Table.aggregate([{ $group: { _id: '$restaurantId', n: { $sum: 1 } } }]);
    const byId = new Map(counts.map((c) => [String(c._id), c.n]));
    const rows = all
      .map((r) => ({ r, limit: getTableLimit(r), used: byId.get(String(r._id)) || 0 }))
      .filter(({ limit }) => limit != null)
      .sort((a, b) => (b.used - b.limit) - (a.used - a.limit));
    console.log(`\n${rows.length} store(s) have a finite table cap. At or over it first:\n`);
    for (const { r, limit, used } of rows.slice(0, 15)) {
      const flag = used >= limit ? '  <-- AT/OVER CAP, cannot add a spot' : '';
      console.log(`  ${r.name.trim().padEnd(28)} ${String(used).padStart(3)}/${String(limit).padEnd(4)} ${capSource(r).padEnd(34)}${flag}`);
    }
    await mongoose.disconnect();
    return;
  }

  const matches = await Restaurant.find({ name: new RegExp(nameArg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).lean();
  if (!matches.length) throw new Error(`No store matches "${nameArg}".`);
  if (matches.length > 1) {
    throw new Error(
      `"${nameArg}" matches ${matches.length} stores — be more specific:\n`
      + matches.map((m) => `    ${m.name.trim()}`).join('\n'),
    );
  }
  const r = matches[0];
  const used = await Table.countDocuments({ restaurantId: r._id });
  const before = getTableLimit(r);

  console.log(`\nstore : ${r.name.trim()}  (${r._id})`);
  console.log(`plan  : ${r.plan?.tier} "${r.plan?.customLabel || ''}" · active=${r.plan?.isActive}`);
  console.log(`tables: ${used} in use`);
  console.log(`cap   : ${before ?? 'unlimited'}   from ${capSource(r)}`);
  if (before != null && used >= before) {
    console.log('        \x1b[31m^ already at or over the cap — "Add spot" 403s for this owner\x1b[0m');
  }

  if (valueArg == null) { await mongoose.disconnect(); return; }

  const clearing = /^(clear|null|none|unset)$/i.test(valueArg);
  const next = clearing ? null : Number(valueArg);
  if (!clearing && (!Number.isInteger(next) || next < 1 || next > 999)) {
    throw new Error(`"${valueArg}" is not a table count between 1 and 999 (or "clear").`);
  }
  if (!clearing && next < used) {
    throw new Error(
      `Refusing: ${r.name.trim()} already has ${used} tables, so a cap of ${next} would strand ${used - next}.\n`
      + '  Delete the extra tables first if that is really the intent.',
    );
  }

  const current = r.plan?.tableLimitOverride ?? null;
  console.log(`\n━━ tableLimitOverride ━━`);
  if (current === next) {
    console.log(`  already ${next ?? 'unset'} — nothing to do`);
  } else {
    console.log(`  ${current ?? 'unset'} → ${next ?? 'unset'}   ${APPLY ? '✓ written' : 'WOULD write'}`);
    if (APPLY) {
      await Restaurant.updateOne({ _id: r._id }, { $set: { 'plan.tableLimitOverride': next } });
      const fresh = await Restaurant.findById(r._id).lean();
      console.log(`  effective cap is now: ${getTableLimit(fresh) ?? 'unlimited'}   from ${capSource(fresh)}`);
    }
  }

  console.log('\n  Nothing else touched — tier, isActive, trialEndsAt and every billing date are as they were.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
