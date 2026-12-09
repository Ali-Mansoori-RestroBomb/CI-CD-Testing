/**
 * Clear paid orders that never left the kitchen board.
 *
 * A takeaway/delivery order settles without its status moving, so it stays in
 * received/preparing/ready forever — the KDS query has no date window. Stores
 * are carrying months of this residue (SUTO Coffee's oldest is from April), and
 * because the board is capped at 25 cards the ghosts can crowd out real orders.
 *
 * `flags.settleClosesOrder` stops NEW ones accumulating. This clears what is
 * already there.
 *
 * Only touches orders that are:
 *   - paid, and
 *   - takeaway (counter + isTakeaway) or delivery — matching the forward rule,
 *     unless --include-direct is passed, and
 *   - older than --min-age-hours (default 24), so nothing live is swept.
 *
 * Dry run unless --apply. Every write is snapshotted to a rollback JSON first.
 *
 *   node src/scripts/close-orphaned-settled-orders.js "Sip & Ku"
 *   node src/scripts/close-orphaned-settled-orders.js "Sip & Ku" --apply
 *   node src/scripts/close-orphaned-settled-orders.js "Sip & Ku" --include-direct --apply
 *   node src/scripts/close-orphaned-settled-orders.js "Sip & Ku" --min-age-hours=72
 *
 * Rollback:
 *   node src/scripts/close-orphaned-settled-orders.js --rollback=<snapshot.json> --apply
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const includeDirect = argv.includes('--include-direct');
const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
const minAgeHours = Number(argv.find((a) => a.startsWith('--min-age-hours='))?.split('=')[1] ?? 24);
const names = argv.filter((a) => !a.startsWith('--'));

const OPEN_STATUSES = ['received', 'preparing', 'ready', 'out_for_delivery'];
const SNAPSHOT_DIR = process.env.RB_SNAPSHOT_DIR || '/tmp';

function fail(msg) { console.error(msg); process.exit(1); }

async function rollback(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Rollback from ${file} — ${snapshot.orders.length} order(s), taken ${snapshot.takenAt}`);
  if (!apply) { console.log('\nDry run. Re-run with --apply to restore.'); return; }
  let restored = 0;
  for (const o of snapshot.orders) {
    const res = await Order.updateOne(
      { _id: o._id },
      o.servedAt === null
        ? { $set: { status: o.status }, $unset: { servedAt: '' } }
        : { $set: { status: o.status, servedAt: new Date(o.servedAt) } }
    );
    restored += res.modifiedCount;
  }
  console.log(`Restored ${restored} order(s).`);
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.db.databaseName}\n`);

  if (rollbackArg) { await rollback(rollbackArg.split('=')[1]); return; }
  if (!names.length) fail('Name at least one store. Refusing to sweep every store at once.');

  const stores = await Restaurant.find(
    { $or: names.map((n) => ({ name: new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })) },
    { name: 1 }
  ).lean();
  if (!stores.length) fail(`No store matched: ${names.join(', ')}`);

  const cutoff = new Date(Date.now() - minAgeHours * 3600000);
  const shapeMatch = includeDirect
    ? [{ orderType: 'counter' }, { orderType: 'delivery' }]
    : [{ orderType: 'counter', isTakeaway: true }, { orderType: 'delivery' }];

  const snapshot = { takenAt: new Date().toISOString(), minAgeHours, includeDirect, orders: [] };
  let wouldClose = 0;

  for (const store of stores) {
    const orders = await Order.find({
      restaurantId: store._id,
      status: { $in: OPEN_STATUSES },
      'payment.status': 'paid',
      createdAt: { $lt: cutoff },
      $or: shapeMatch,
    }).select('orderNumber status orderType isTakeaway createdAt total servedAt payment.paidAt').lean();

    console.log(`${store.name} — ${orders.length} orphaned paid order(s) older than ${minAgeHours}h`);
    for (const o of orders) {
      const target = o.orderType === 'delivery' ? 'delivered' : 'served';
      const age = ((Date.now() - new Date(o.createdAt)) / 86400000).toFixed(1);
      console.log(
        `  ${o.orderNumber.padEnd(10)} ${o.status.padEnd(15)} -> ${target.padEnd(9)} ` +
        `${o.orderType}${o.isTakeaway ? '+TA' : ''}  ₹${o.total}  ${age}d old`
      );
      // Backdate to when the money was taken, never to now — stamping a 26-day-old
      // order as served today would move real revenue into today's report.
      const closedAt = o.servedAt || o.payment?.paidAt || o.createdAt;
      snapshot.orders.push({
        _id: String(o._id),
        status: o.status,
        servedAt: o.servedAt ? new Date(o.servedAt).toISOString() : null,
        closedAt: new Date(closedAt).toISOString(),
        target,
      });
      wouldClose += 1;
    }
    // Left behind on purpose — surfaced so the number is never a silent omission.
    const skipped = await Order.countDocuments({
      restaurantId: store._id,
      status: { $in: OPEN_STATUSES },
      'payment.status': 'paid',
      createdAt: { $lt: cutoff },
      $nor: shapeMatch,
    });
    if (skipped) console.log(`  (${skipped} paid dine-in/direct-counter order(s) left alone${includeDirect ? '' : ' — pass --include-direct to sweep direct counter too'})`);
  }

  if (!wouldClose) { console.log('\nNothing to close.'); return; }
  if (!apply) { console.log(`\nDry run — ${wouldClose} order(s) would be closed. Re-run with --apply.`); return; }

  const file = path.join(SNAPSHOT_DIR, `close-orphaned-orders-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
  console.log(`\nRollback snapshot: ${file}`);

  let closed = 0;
  for (const o of snapshot.orders) {
    const res = await Order.updateOne(
      { _id: o._id, status: { $in: OPEN_STATUSES } },
      { $set: { status: o.target, servedAt: new Date(o.closedAt) } }
    );
    closed += res.modifiedCount;
  }
  console.log(`Closed ${closed} order(s).`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
