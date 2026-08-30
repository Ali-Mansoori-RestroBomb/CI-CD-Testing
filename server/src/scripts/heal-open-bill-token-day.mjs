/**
 * Give every round of a still-OPEN bill the same token day.
 *
 * Rounds punched before the tokenMintedAt cascade shipped (checkNumber.service.js
 * reserveRoundNumbering) carry a null tokenMintedAt, while their bill's first round
 * carries a real one. That mixed state is harmless while the bill settles on its own
 * token day — the null rounds fall back to payment.paidAt and land alongside round 1.
 * It only bites in one narrow window: a bill settled AFTER the business day rolls over
 * but BEFORE the rollover cron's next tick (it runs every minute). Then round 1 counts
 * on the old day by its token while the null rounds count on the new day by paidAt, and
 * a single bill is split across two days' revenue.
 *
 * This pre-applies exactly what the rollover cron would stamp anyway, closing that
 * window. Only open bills are touched — a settled bill's day is already decided, and a
 * closed session's leftover unpaid round never enters revenue (settledMatch requires
 * payment.status 'paid'), so both are deliberately left alone.
 *
 * Idempotent: only ever fills a NULL, never overwrites an existing value.
 *
 *   node src/scripts/heal-open-bill-token-day.mjs           # dry run
 *   node src/scripts/heal-open-bill-token-day.mjs --apply   # write
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');

await mongoose.connect(process.env.MONGODB_URI);
const Restaurant = (await import('../models/Restaurant.js')).default;
const Order = (await import('../models/Order.js')).default;
const TableSession = (await import('../models/TableSession.js')).default;

const openSessions = await TableSession.find({ endedAt: null })
  .select('_id restaurantId tokenNumber checkNumber tokenMintedAt startedAt').lean();

console.log(`${APPLY ? 'APPLYING' : 'DRY RUN'} — ${openSessions.length} open bill(s) platform-wide\n`);

const plan = [];
for (const s of openSessions) {
  // Same reference the rollover sweep uses: the session's own token day, falling
  // back to when it opened for a session that predates the field entirely.
  const target = s.tokenMintedAt || s.startedAt;
  if (!target) continue;
  const nulls = await Order.countDocuments({
    sessionId: s._id, tokenMintedAt: null, status: { $nin: ['cancelled', 'rejected'] },
  });
  if (!nulls) continue;
  const r = await Restaurant.findById(s.restaurantId).select('name').lean();
  plan.push({ sessionId: s._id, target, nulls, name: r?.name || String(s.restaurantId), token: s.tokenNumber, check: s.checkNumber });
}

if (!plan.length) {
  console.log('Nothing to heal — every open bill already agrees on its day.');
  await mongoose.disconnect();
  process.exit(0);
}

for (const p of plan) {
  console.log(`${p.name} — #${p.token} ${p.check || ''}: ${p.nulls} round(s) → ${p.target.toISOString()}`);
}
console.log(`\n${plan.length} bill(s), ${plan.reduce((a, b) => a + b.nulls, 0)} round(s) to stamp.`);

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to make the change.');
  await mongoose.disconnect();
  process.exit(0);
}

let written = 0;
for (const p of plan) {
  const res = await Order.updateMany(
    { sessionId: p.sessionId, tokenMintedAt: null, status: { $nin: ['cancelled', 'rejected'] } },
    { $set: { tokenMintedAt: p.target } },
  );
  written += res.modifiedCount;
}
console.log(`\nWrote ${written} round(s).`);

const left = [];
for (const p of plan) {
  const n = await Order.countDocuments({ sessionId: p.sessionId, tokenMintedAt: null, status: { $nin: ['cancelled', 'rejected'] } });
  if (n) left.push(`${p.name} #${p.token}: ${n}`);
}
console.log(left.length ? `Still mixed: ${left.join(', ')}` : 'Verified: every open bill now agrees on its day.');

await mongoose.disconnect();
