/**
 * One-off repair: Jalaram's six carried-over bills (#206-#211) settled after
 * midnight on 2026-08-30 but belong to the 2026-08-29 business day — they were
 * never renumbered into the new day's sequence, so their number says yesterday.
 *
 * Their tokenMintedAt is currently unusable as a day marker:
 *   - #206      → null (never backfilled)
 *   - #207-#211 → exactly 2026-08-29T18:30:00.000Z, the midnight boundary instant,
 *                 an artifact of an earlier hand-written correction. That reads as
 *                 the NEW day, so revenue landed on 2026-08-30 while every order
 *                 list showed the bills under 2026-08-29 — a ₹9,779 gap the owner
 *                 could not reconcile against a tally of today's tokens.
 *
 * Fix: stamp each bill's true origin (its TableSession.startedAt) onto the session
 * and every one of its orders, so the bill counts on the day its number belongs to
 * (see settledMatch, ../utils/orderRollup.js).
 *
 * Scoping: bills are located by checkNumber, which is unique per restaurant, and
 * every write is keyed on the resulting exact _id / sessionId. Never by tokenNumber
 * — that resets daily, so an unscoped match silently hits every past day's use of
 * the same number.
 *
 *   node src/scripts/fix-jalaram-carryover-token-day.mjs           # dry run
 *   node src/scripts/fix-jalaram-carryover-token-day.mjs --apply   # write
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const CHECK_NUMBERS = ['ORD-1009', 'ORD-1010', 'ORD-1011', 'ORD-1012', 'ORD-1013', 'ORD-1014'];
const RESTAURANT = /jalaram/i;
/** The business day these bills belong to, and the day they were wrongly counted on. */
const OWNS_DAY = '2026-08-29';
const WRONG_DAY = '2026-08-30';

await mongoose.connect(process.env.MONGODB_URI);

const Restaurant = (await import('../models/Restaurant.js')).default;
const Order = (await import('../models/Order.js')).default;
const TableSession = (await import('../models/TableSession.js')).default;
const { computeTodaySummary } = await import('../utils/todaySummary.js');
const { businessWindow } = await import('../utils/businessWindow.js');

const restaurant = await Restaurant.findOne({ name: RESTAURANT })
  .select('name settings.timezone settings.businessDayStart').lean();
if (!restaurant) throw new Error('Restaurant not found');

const revenueOn = async (ymd) => {
  const { start, end } = businessWindow(restaurant, ymd, ymd);
  const { totals } = await computeTodaySummary(restaurant._id, { start, end });
  return totals;
};

const before = { [OWNS_DAY]: await revenueOn(OWNS_DAY), [WRONG_DAY]: await revenueOn(WRONG_DAY) };

const sessions = await TableSession.find({ restaurantId: restaurant._id, checkNumber: { $in: CHECK_NUMBERS } })
  .select('checkNumber tokenNumber tokenMintedAt startedAt').lean();

if (sessions.length !== CHECK_NUMBERS.length) {
  throw new Error(`Expected ${CHECK_NUMBERS.length} sessions, found ${sessions.length} — aborting rather than guessing`);
}

const { start: ownsStart } = businessWindow(restaurant, OWNS_DAY, OWNS_DAY);
const { start: wrongStart } = businessWindow(restaurant, WRONG_DAY, WRONG_DAY);

console.log(`${restaurant.name} — ${APPLY ? 'APPLYING' : 'DRY RUN'}\n`);
console.log('bill      token  startedAt (true origin)   tokenMintedAt now        → after');
console.log('-'.repeat(92));

const plan = [];
for (const s of sessions.sort((a, b) => a.tokenNumber - b.tokenNumber)) {
  const target = s.startedAt;
  // Guard: only ever move a bill BACK to a day it genuinely started on. If its
  // origin is not inside the day we claim it owns, something is not as expected —
  // skip it rather than write a value we cannot justify.
  const ok = target && target >= ownsStart && target < wrongStart;
  console.log(
    `${s.checkNumber}  ${String(s.tokenNumber).padStart(4)}   ${target?.toISOString() || '—'}  `
    + `${(s.tokenMintedAt?.toISOString() || 'null').padEnd(24)} → ${ok ? target.toISOString() : 'SKIP (origin outside ' + OWNS_DAY + ')'}`,
  );
  if (ok) plan.push({ sessionId: s._id, checkNumber: s.checkNumber, target });
}

const orderCount = await Order.countDocuments({ sessionId: { $in: plan.map((p) => p.sessionId) } });
console.log(`\n${plan.length} bill(s), ${orderCount} order row(s) to restamp.`);

if (!APPLY) {
  console.log(`\nRevenue now — ${OWNS_DAY}: ₹${before[OWNS_DAY].revenue} (${before[OWNS_DAY].orders} bills)`
    + ` | ${WRONG_DAY}: ₹${before[WRONG_DAY].revenue} (${before[WRONG_DAY].orders} bills)`);
  console.log('\nNothing written. Re-run with --apply to make the change.');
  await mongoose.disconnect();
  process.exit(0);
}

let sessionsWritten = 0;
let ordersWritten = 0;
for (const p of plan) {
  const s = await TableSession.updateOne({ _id: p.sessionId }, { $set: { tokenMintedAt: p.target } });
  sessionsWritten += s.modifiedCount;
  const o = await Order.updateMany({ sessionId: p.sessionId }, { $set: { tokenMintedAt: p.target } });
  ordersWritten += o.modifiedCount;
}
console.log(`\nWrote: ${sessionsWritten} session(s), ${ordersWritten} order row(s).`);

const after = { [OWNS_DAY]: await revenueOn(OWNS_DAY), [WRONG_DAY]: await revenueOn(WRONG_DAY) };
console.log('\nVerified via the live computeTodaySummary (not a re-implementation):');
for (const day of [OWNS_DAY, WRONG_DAY]) {
  const b = before[day]; const a = after[day];
  console.log(`  ${day}: ₹${b.revenue} (${b.orders} bills) → ₹${a.revenue} (${a.orders} bills)`
    + `   [${a.revenue - b.revenue >= 0 ? '+' : ''}${Math.round((a.revenue - b.revenue) * 100) / 100}]`);
}

await mongoose.disconnect();
