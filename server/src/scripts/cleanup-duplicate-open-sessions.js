/**
 * One-time cleanup of duplicate open TableSessions per table.
 *
 * A find-then-create race in createOrder / startTableSession could produce
 * multiple open (endedAt: null) sessions for the same table. This script
 * finds all such tables and, for each duplicate set:
 *
 *   - KEEPS the session that has the most recent non-cancelled order.
 *     If no orders exist in any session, keeps the most recently started one.
 *   - CLOSES the other sessions by setting endedAt = now, BUT ONLY when
 *     they have ZERO non-cancelled orders (never silently closes a session
 *     with real orders — those are logged as warnings for manual review).
 *
 * Idempotent: re-running on a clean DB is a no-op.
 * Safe: never deletes or modifies Order documents.
 *
 * Usage (from repo root):
 *   MONGODB_URI=<uri> node server/src/scripts/cleanup-duplicate-open-sessions.js
 *
 * DO NOT run this script automatically; it is a manual remediation tool.
 */
import mongoose from 'mongoose';
import TableSession from '../models/TableSession.js';
import Order from '../models/Order.js';

export async function runCleanup() {
  // Find all tables that have more than one open session.
  const duplicates = await TableSession.aggregate([
    { $match: { endedAt: null } },
    { $group: { _id: { restaurantId: '$restaurantId', tableId: '$tableId' }, count: { $sum: 1 }, sessionIds: { $push: '$_id' } } },
    { $match: { count: { $gt: 1 } } },
  ]);

  let tablesInspected = 0;
  let sessionsClosed = 0;
  let tablesWithConflict = 0;
  const warnings = [];

  for (const dup of duplicates) {
    tablesInspected++;
    const { restaurantId, tableId } = dup._id;
    const sessionIds = dup.sessionIds;

    // For each session, count non-cancelled orders and find the most recent one.
    const sessionMeta = await Promise.all(
      sessionIds.map(async (sid) => {
        const orders = await Order.find({
          sessionId: sid,
          status: { $nin: ['cancelled'] },
        })
          .sort({ createdAt: -1 })
          .select('_id createdAt')
          .lean();
        const session = await TableSession.findById(sid).select('startedAt').lean();
        return {
          sessionId: sid,
          orderCount: orders.length,
          latestOrderCreatedAt: orders[0]?.createdAt ?? null,
          startedAt: session?.startedAt ?? new Date(0),
        };
      })
    );

    // Determine which session to keep.
    // Prefer the one with the most recent non-cancelled order.
    // Tie-break: most recently started session.
    const withOrders = sessionMeta.filter((m) => m.orderCount > 0);
    let keeper;
    if (withOrders.length > 0) {
      keeper = withOrders.reduce((best, cur) =>
        cur.latestOrderCreatedAt > best.latestOrderCreatedAt ? cur : best
      );
    } else {
      // No orders in any session — keep the most recently started one.
      keeper = sessionMeta.reduce((best, cur) =>
        cur.startedAt > best.startedAt ? cur : best
      );
    }

    // Identify sessions to close (everything except the keeper).
    const toClose = sessionMeta.filter((m) => m.sessionId.toString() !== keeper.sessionId.toString());

    for (const candidate of toClose) {
      if (candidate.orderCount > 0) {
        // Has real orders — do NOT close; log for manual review.
        warnings.push({
          restaurantId: restaurantId.toString(),
          tableId: tableId.toString(),
          sessionId: candidate.sessionId.toString(),
          orderCount: candidate.orderCount,
          message: 'Duplicate session has orders — skipped, needs manual review',
        });
        tablesWithConflict++;
        continue;
      }
      // Empty duplicate — safe to close.
      await TableSession.updateOne(
        { _id: candidate.sessionId, endedAt: null },
        { $set: { endedAt: new Date(), closedBy: 'cleanup-script' } }
      );
      sessionsClosed++;
    }
  }

  return { tablesInspected, sessionsClosed, tablesWithConflict, warnings };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  console.log('Connected to MongoDB. Running duplicate session cleanup...\n');
  const result = await runCleanup();
  console.log('Summary:');
  console.log(`  Tables with duplicate open sessions found : ${result.tablesInspected}`);
  console.log(`  Empty duplicate sessions closed           : ${result.sessionsClosed}`);
  console.log(`  Sessions with orders skipped (manual fix) : ${result.tablesWithConflict}`);
  if (result.warnings.length > 0) {
    console.log('\nWARNINGS — sessions with real orders that were NOT closed:');
    for (const w of result.warnings) {
      console.log(`  restaurantId=${w.restaurantId} tableId=${w.tableId} sessionId=${w.sessionId} orderCount=${w.orderCount}`);
    }
  }
  await mongoose.disconnect();
}
