/**
 * Close a TableSession that has zero live (non-cancelled/non-rejected) orders
 * but was never marked ended — a "ghost" open table.
 *
 * Root cause: decrementOrderItem ("−" the last item on a round) cancels the
 * empty round but, until 2026-09-09, never checked whether that left the
 * session with no billable orders at all — cancelOrder's own "free the spot"
 * step (step 8) already did this; decrementOrderItem was the one path that
 * didn't. A captain removing the only item on a table's only round left the
 * session open FOREVER: invisible on the spot map (no live orders, looks
 * free), but still `endedAt: null` in the database — which is the ONLY thing
 * the midnight token-rollover sweep checks (cron.service.js,
 * runTokenRolloverSweep). Every night it stayed open, the sweep minted a
 * fresh token onto it and rolled it into the new business day, silently
 * burning the day's #1 (or lower) slot on a table nobody could see or find.
 *
 * Confirmed live at Jalaram Kathiyawadi: table P-1's session (started
 * 2026-09-08 13:50 IST, its only order cancelled seven minutes later) took
 * token #1 of 2026-09-09 while showing zero orders anywhere, so the day's
 * visible numbering started at #2.
 *
 * The code path is fixed (order.controller.js decrementOrderItem now runs
 * the same free-the-spot check cancelOrder already had). This script clears
 * whatever the bug already left behind — every restaurant, not just Jalaram,
 * since nothing scoped the bug to one outlet.
 *
 * A session only qualifies if:
 *   - endedAt is null/absent, and
 *   - it has zero orders with status NOT IN (cancelled, rejected), and
 *   - it is older than --min-age-hours (default 2, so a table mid-service
 *     that simply hasn't been punched yet in the last few minutes is never
 *     touched).
 *
 * Dry run unless --apply. Every write is snapshotted to a rollback JSON.
 *
 *   node src/scripts/close-abandoned-empty-sessions.js               # all restaurants, dry run
 *   node src/scripts/close-abandoned-empty-sessions.js "Jalaram"     # one restaurant, dry run
 *   node src/scripts/close-abandoned-empty-sessions.js "Jalaram" --apply
 *   node src/scripts/close-abandoned-empty-sessions.js --min-age-hours=6
 *
 * Rollback:
 *   node src/scripts/close-abandoned-empty-sessions.js --rollback=<snapshot.json> --apply
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import Order from '../models/Order.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
const minAgeHours = Number(argv.find((a) => a.startsWith('--min-age-hours='))?.split('=')[1] ?? 2);
const nameArg = argv.find((a) => !a.startsWith('--'));

async function rollback(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Restoring ${snapshot.sessions.length} session(s) from ${file}`);
  for (const s of snapshot.sessions) {
    await TableSession.updateOne(
      { _id: s._id },
      apply ? { $unset: { endedAt: '', closedBy: '' } } : {},
    );
    console.log(`  ${apply ? 'reopened' : '(dry run) would reopen'} session ${s._id} (table ${s.tableId})`);
  }
  if (!apply) console.log('\nDry run — nothing restored. Re-run with --apply.');
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  if (rollbackArg) {
    await rollback(rollbackArg.split('=')[1]);
    await mongoose.disconnect();
    return;
  }

  const restaurantFilter = nameArg ? { name: new RegExp(nameArg, 'i') } : {};
  const restaurants = await Restaurant.find(restaurantFilter).select('_id name').lean();
  if (nameArg && restaurants.length !== 1) {
    console.error(restaurants.length
      ? `Ambiguous — ${restaurants.length} outlets match "${nameArg}":`
      : `No outlet matches "${nameArg}".`);
    for (const r of restaurants) console.error(`  - ${r.name}`);
    await mongoose.disconnect();
    process.exitCode = 1;
    return;
  }

  const cutoff = new Date(Date.now() - minAgeHours * 60 * 60 * 1000);
  const candidates = [];

  for (const r of restaurants) {
    const openSessions = await TableSession.find({
      restaurantId: r._id,
      endedAt: null,
      startedAt: { $lt: cutoff },
    }).select('_id tableId startedAt tokenNumber').lean();

    for (const s of openSessions) {
      const billableCount = await Order.countDocuments({
        restaurantId: r._id,
        sessionId: s._id,
        status: { $nin: ['cancelled', 'rejected'] },
      });
      if (billableCount === 0) {
        const cancelledOrders = await Order.find({ restaurantId: r._id, sessionId: s._id })
          .select('orderNumber status cancelReason').lean();
        candidates.push({ restaurant: r, session: s, cancelledOrders });
      }
    }
  }

  if (!candidates.length) {
    console.log(`No abandoned empty sessions found${nameArg ? ` for "${nameArg}"` : ' across any restaurant'} (older than ${minAgeHours}h, zero live orders).`);
    await mongoose.disconnect();
    return;
  }

  console.log(`Found ${candidates.length} abandoned empty session(s):\n`);
  for (const c of candidates) {
    const ageHrs = ((Date.now() - new Date(c.session.startedAt).getTime()) / 3600000).toFixed(1);
    console.log(`  ${c.restaurant.name} — table ${c.session.tableId}`);
    console.log(`    session ${c.session._id}, open ${ageHrs}h, currently holds token #${c.session.tokenNumber ?? 'none'}`);
    for (const o of c.cancelledOrders) console.log(`    order ${o.orderNumber}: ${o.status} (${o.cancelReason || 'no reason recorded'})`);
  }

  if (!apply) {
    console.log(`\nDRY RUN — nothing closed. Re-run with --apply to close ${candidates.length} session(s).`);
    return;
  }

  const now = new Date();
  const snapshot = { closedAt: now.toISOString(), sessions: candidates.map((c) => ({ _id: c.session._id, tableId: c.session.tableId, restaurant: c.restaurant.name })) };
  const snapshotPath = path.join(process.cwd(), `close-abandoned-empty-sessions-${now.toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2));

  for (const c of candidates) {
    await TableSession.updateOne(
      { _id: c.session._id, endedAt: null },
      { $set: { endedAt: now, closedBy: 'script:close-abandoned-empty-sessions' } },
    );
    console.log(`  closed session ${c.session._id} (${c.restaurant.name})`);
  }
  console.log(`\nClosed ${candidates.length} session(s). Snapshot for rollback: ${snapshotPath}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
