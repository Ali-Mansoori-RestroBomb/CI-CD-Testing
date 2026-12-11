/**
 * One-off: re-file closed drawers under the business day they TRADED on.
 *
 * Before tradingDayAnchor, a drawer's date was the start of its window. A store
 * that closes ~23:30 and opens the next drawer straight away (9 Teas Virar) had
 * every following day filed a day early in the Master Register: one date twice,
 * the next day "never opened". This recomputes each closed drawer's shiftDate
 * with the same rule a close now uses. Only `shiftDate` changes: no money,
 * counts, windows or orders are touched.
 *
 * Dry run by default. --apply writes a rollback file first.
 *
 *   node src/scripts/redate-drawers-by-trading.js --restaurant <id> [--restaurant <id>] [--since 2026-10-01] [--apply] [--out-dir <dir>]
 *   node src/scripts/redate-drawers-by-trading.js --rollback <file> [--apply]
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { tradingDayAnchor, businessDateIST } from '../services/drawerClose.service.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

const ist = (d) => new Date(d).toLocaleString('en-GB', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});

function parseArgs(argv) {
  const out = { apply: false, restaurants: [], since: '2026-10-01', outDir: process.cwd(), rollback: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') out.apply = true;
    else if (argv[i] === '--restaurant') out.restaurants.push(argv[++i]);
    else if (argv[i] === '--since') out.since = argv[++i];
    else if (argv[i] === '--out-dir') out.outDir = argv[++i];
    else if (argv[i] === '--rollback') out.rollback = argv[++i];
  }
  return out;
}

async function rollback(file, apply) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`${rows.length} drawers in ${file}`);
  if (!apply) { console.log('Dry run. Add --apply to restore these dates.'); return; }
  for (const r of rows) {
    await ShiftReport.updateOne({ _id: r._id, shiftDate: new Date(r.newShiftDate) }, { $set: { shiftDate: new Date(r.oldShiftDate) } });
  }
  console.log('Restored.');
}

async function plan(restaurantId, since) {
  const restaurant = await Restaurant.findById(restaurantId).select('name settings.businessDayStart').lean();
  if (!restaurant) throw new Error(`No restaurant ${restaurantId}`);
  const offsetMin = businessDayOffsetMinutes(restaurant);
  const drawers = await ShiftReport.find({
    restaurantId, status: 'closed', closedAt: { $gte: new Date(`${since}T00:00:00+05:30`) },
  }).select('shiftDate openedAt windowFrom closedAt').sort({ closedAt: 1 }).lean();

  const changes = [];
  for (const d of drawers) {
    // The window the close counted: closeShift saves it as openedAt.
    const shiftStart = d.openedAt || d.windowFrom;
    if (!shiftStart || !d.closedAt) continue;
    const orders = await Order.find({
      restaurantId, createdAt: { $gte: shiftStart, $lte: d.closedAt }, 'internal.isInternal': { $ne: true },
    }).select('createdAt total status').lean();
    const anchor = tradingDayAnchor({ orders, shiftStart, shiftEnd: d.closedAt, offsetMin });
    const oldDay = businessDateIST(d.shiftDate, offsetMin);
    const newDay = businessDateIST(anchor, offsetMin);
    if (oldDay !== newDay) {
      changes.push({
        _id: String(d._id), restaurantId: String(restaurantId),
        window: `${ist(shiftStart)} -> ${ist(d.closedAt)}`, orders: orders.length,
        oldDay, newDay, oldShiftDate: d.shiftDate, newShiftDate: anchor,
      });
    }
  }
  return { name: restaurant.name, total: drawers.length, changes };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    if (args.rollback) return await rollback(args.rollback, args.apply);
    if (!args.restaurants.length) throw new Error('Give at least one --restaurant <id>');

    const all = [];
    for (const id of args.restaurants) {
      const { name, total, changes } = await plan(id, args.since);
      console.log(`\n## ${name}: ${changes.length} of ${total} closed drawers since ${args.since} move`);
      for (const c of changes) console.log(`  ${c.window}  ${c.orders} bills  ${c.oldDay} -> ${c.newDay}`);
      all.push(...changes);
    }
    if (!args.apply) { console.log('\nDry run. Add --apply to write these dates.'); return; }
    if (!all.length) { console.log('\nNothing to change.'); return; }

    const file = path.join(args.outDir, `redate-drawers-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
    console.log(`\nRollback file: ${file}`);
    let n = 0;
    for (const c of all) {
      // Matched on the old date too: a drawer edited since the dry run is left alone.
      const r = await ShiftReport.updateOne(
        { _id: c._id, status: 'closed', shiftDate: new Date(c.oldShiftDate) },
        { $set: { shiftDate: new Date(c.newShiftDate) } },
      );
      n += r.modifiedCount;
    }
    console.log(`Re-dated ${n} of ${all.length} drawers.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
