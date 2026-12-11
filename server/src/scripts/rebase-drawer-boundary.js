/**
 * One-off: move the boundary between a just-closed drawer and the open one back to
 * a business-day start, so the day's early sales belong to the day's drawer.
 *
 * A drawer left open across several days sweeps the next morning's trading into the
 * OLD drawer when it is finally closed — openShift then starts the new window at the
 * previous close (it must, or the same sales land in both drawers). This re-cuts the
 * boundary at the business-day start and recomputes the closed report so nothing is
 * counted twice.
 *
 * Optionally records the closed drawer's cash as counted in full (actual = expected,
 * variance 0) for a close where nobody entered a count.
 *
 * Money is never invented: the two drawers' revenue after this equals their revenue
 * before, just split at a different instant.
 *
 *   node src/scripts/rebase-drawer-boundary.js --restaurant <id> --at <ISO> [--count-cash] [--apply]
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import ShiftReport from '../models/ShiftReport.js';
import Restaurant from '../models/Restaurant.js';
import { buildCloseReportFields } from '../services/drawerClose.service.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ist = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

function parseArgs(argv) {
  const out = { apply: false, restaurant: null, at: null, countCash: false, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') out.apply = true;
    else if (argv[i] === '--count-cash') out.countCash = true;
    else if (argv[i] === '--restaurant') out.restaurant = argv[++i];
    else if (argv[i] === '--at') out.at = argv[++i];
    else if (argv[i] === '--out') out.out = argv[++i];
  }
  return out;
}

export async function rebaseBoundary({ restaurantId, at, countCash, apply, outPath }) {
  const boundary = new Date(at);
  if (Number.isNaN(boundary.getTime())) throw new Error(`--at is not a valid date: ${at}`);

  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new Error('Restaurant not found');

  const open = await ShiftReport.findOne({ restaurantId, status: 'open' }).sort({ openedAt: -1 });
  const closed = await ShiftReport.findOne({ restaurantId, status: 'closed' }).sort({ closedAt: -1 });
  if (!open) throw new Error('No open drawer');
  if (!closed) throw new Error('No closed drawer to re-cut against');

  const shiftStart = new Date(closed.windowFrom || closed.openedAt);
  if (boundary <= shiftStart) throw new Error('Boundary is before the closed drawer opened');
  if (boundary > new Date()) throw new Error('Boundary is in the future');

  console.log(`[rebase] ${restaurant.name}`);
  console.log(`  closed drawer : ${ist(shiftStart)} → ${ist(closed.closedAt)}   revenue ₹${round2(closed.totalRevenue)} (${closed.totalOrders} orders)`);
  console.log(`  open drawer   : window from ${ist(open.windowFrom || open.openedAt)}`);
  console.log(`  new boundary  : ${ist(boundary)}`);

  // Recompute the closed report as if it had ended at the boundary.
  const recomputed = await buildCloseReportFields(restaurantId, {
    shiftStart,
    shiftEnd: boundary,
    openingFloat: closed.openingFloat || 0,
    actualCash: null,
    notes: closed.notes,
    denominations: closed.denominations || [],
  });

  const expected = recomputed.paymentSummary.cash.expected;
  if (countCash) {
    recomputed.paymentSummary.cash.actual = expected;
    recomputed.paymentSummary.cash.variance = 0;
  } else {
    recomputed.paymentSummary.cash.actual = closed.paymentSummary?.cash?.actual ?? expected;
    recomputed.paymentSummary.cash.variance = round2(recomputed.paymentSummary.cash.actual - expected);
  }

  const movedRevenue = round2((closed.totalRevenue || 0) - (recomputed.totalRevenue || 0));
  console.log('  --- after ---');
  console.log(`  closed revenue: ₹${round2(closed.totalRevenue)} → ₹${round2(recomputed.totalRevenue)}   (₹${movedRevenue} moves to the open drawer)`);
  console.log(`  closed orders : ${closed.totalOrders} → ${recomputed.totalOrders}`);
  console.log(`  cash expected : ₹${round2(closed.paymentSummary?.cash?.expected)} → ₹${round2(expected)}`);
  console.log(`  cash counted  : ₹${round2(closed.paymentSummary?.cash?.actual)} → ₹${round2(recomputed.paymentSummary.cash.actual)}`);
  console.log(`  cash variance : ₹${round2(closed.paymentSummary?.cash?.variance)} → ₹${round2(recomputed.paymentSummary.cash.variance)}`);

  if (!apply) { console.log('[rebase] DRY RUN — nothing written.'); return; }

  const snapshot = outPath || path.join(process.cwd(), `rebase-drawer-rollback-${Date.now()}.json`);
  fs.writeFileSync(snapshot, JSON.stringify({ closed, open }, null, 2));
  console.log(`[rebase] rollback snapshot → ${snapshot}`);

  // closedAt stays as the moment the button was actually pressed — that is a fact.
  // Only the window the report covers, and its totals, are re-cut.
  closed.set({
    totalRevenue: recomputed.totalRevenue,
    totalOrders: recomputed.totalOrders,
    cancelledOrders: recomputed.cancelledOrders,
    cancelledAmount: recomputed.cancelledAmount,
    gstCollected: recomputed.gstCollected,
    paymentSummary: recomputed.paymentSummary,
    openTokenTabs: recomputed.openTokenTabs,
    notes: [closed.notes, `Window re-cut to ${ist(boundary)}; later sales belong to the next drawer.${countCash ? ' Cash recorded as counted in full at close.' : ''}`]
      .filter(Boolean).join(' — ').slice(0, 500),
  });
  await closed.save();

  open.set({ windowFrom: boundary });
  await open.save();

  console.log('[rebase] applied — closed report re-cut, open drawer now starts at the boundary.');
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.restaurant || !args.at) {
    console.error('Usage: --restaurant <id> --at <ISO datetime> [--count-cash] [--apply]');
    process.exit(1);
  }
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  mongoose.connect(uri)
    .then(() => rebaseBoundary({ restaurantId: args.restaurant, at: args.at, countCash: args.countCash, apply: args.apply, outPath: args.out }))
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch((e) => { console.error('[rebase] FAILED:', e.message); process.exit(1); });
}
