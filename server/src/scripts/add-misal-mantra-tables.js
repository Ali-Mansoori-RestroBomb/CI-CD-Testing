/**
 * Add 7 dine-in tables to Misal Mantra (cafe segment).
 * Existing counter table is left untouched.
 *
 * Usage from server/:
 *   node --env-file=.env src/scripts/add-misal-mantra-tables.js
 *
 * Idempotent — looks up by (restaurantId, tableType='dine_in', tableNumber)
 * and only creates ones that don't exist.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';

const RESTAURANT_ID = '6a0e8bdc35155700d62aef1a';
const TABLE_COUNT = 7;
const DEFAULT_CAPACITY = 4; // 4-seater; owner can adjust per table in dashboard

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB\n');

  const rid = new mongoose.Types.ObjectId(RESTAURANT_ID);
  const restaurant = await Restaurant.findById(rid).lean();
  if (!restaurant) { console.error(`Restaurant ${RESTAURANT_ID} not found`); process.exit(1); }
  console.log(`Restaurant: ${restaurant.name.trim()} (segment=${restaurant.segment})\n`);

  console.log('━━ Adding dine-in tables 1–' + TABLE_COUNT + ' ━━');
  let added = 0, skipped = 0;
  for (let n = 1; n <= TABLE_COUNT; n++) {
    const existing = await Table.findOne({ restaurantId: rid, tableType: 'dine_in', tableNumber: n });
    if (existing) {
      console.log(`  SKIP    Table ${n} exists (qrToken=${existing.qrToken?.slice(0, 12)}...)`);
      skipped++;
      continue;
    }
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(RESTAURANT_ID, token, restaurant.slug, 'dine_in');
    const t = await Table.create({
      restaurantId: rid,
      tableType: 'dine_in',
      tableNumber: n,
      label: `Table ${n}`,
      qrToken: token,
      qrUrl,
      isActive: true,
      orderingEnabled: true,
      capacity: DEFAULT_CAPACITY,
      isAc: false,
    });
    console.log(`  ADD     Table ${n}  →  ${qrUrl}`);
    added++;
  }

  // Summary of all tables
  console.log('\n━━ All tables for this restaurant ━━');
  const all = await Table.find({ restaurantId: rid }).sort({ tableType: 1, tableNumber: 1 }).lean();
  all.forEach(t => {
    console.log(`  ${t.tableType.padEnd(8)}  #${String(t.tableNumber).padStart(2)}  ${t.label?.padEnd(18) || ''}  ${t.qrUrl || '(no url)'}`);
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Tables added:    ${added} new / ${TABLE_COUNT} requested`);
  console.log(`Tables skipped:  ${skipped} (already existed)`);
  console.log(`Total now:       ${all.length}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
