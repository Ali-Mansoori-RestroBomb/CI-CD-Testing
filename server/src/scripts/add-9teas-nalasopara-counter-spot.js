/**
 * 9 Teas Nalasopara — add the missing "Counter Pickup" spot (spot 0).
 *
 * Every other 9 Teas branch (Cafe, Vasai, Virar) already has it; Nalasopara is the only
 * one without, so this mirrors the siblings field-for-field rather than inventing settings:
 *   tableNumber 0 · label "Counter Pickup" · tableType counter · isAc false · capacity 4
 *
 * isAc:false matters — the branch runs AC/non-AC zone pricing, and a counter pickup must
 * bill at base (non-AC) prices.
 *
 * Idempotent: re-running skips if a counter spot already exists.
 *
 * Dry run:  node src/scripts/add-9teas-nalasopara-counter-spot.js
 * Apply:    node src/scripts/add-9teas-nalasopara-counter-spot.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Table from '../models/Table.js';
import Restaurant from '../models/Restaurant.js';
import { generateTableToken } from '../services/qr.service.js';

const APPLY = process.argv.includes('--apply');

const SPEC = {
  tableNumber: 0,
  label: 'Counter Pickup',
  tableType: 'counter',
  isAc: false,
  capacity: 4,
};

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(APPLY ? '── APPLY ──' : '── DRY RUN (pass --apply to write) ──');

  const restaurant = await Restaurant.findOne({ name: /9 Teas Nalasopara/i }).select('name').lean();
  if (!restaurant) throw new Error('9 Teas Nalasopara not found');
  const rid = restaurant._id;
  console.log(`restaurant : ${restaurant.name} (${rid})`);

  const existing = await Table.findOne({ restaurantId: rid, $or: [{ tableType: 'counter' }, { tableNumber: 0 }] }).lean();
  if (existing) {
    console.log(`SKIP  counter spot already exists — #${existing.tableNumber} "${existing.label}" (token=${existing.qrToken})`);
  } else if (!APPLY) {
    console.log(`ADD   #${SPEC.tableNumber} "${SPEC.label}" · ${SPEC.tableType} · ${SPEC.isAc ? 'AC' : 'non-AC'} · cap ${SPEC.capacity}`);
  } else {
    const t = await Table.create({ restaurantId: rid, qrToken: generateTableToken(), isActive: true, orderingEnabled: true, ...SPEC });
    console.log(`ADD   #${t.tableNumber} "${t.label}" (token=${t.qrToken})`);
    console.log(`      counter menu: https://order.restrobomb.com/r/${rid}/counter/${t.qrToken}`);
  }

  const all = await Table.find({ restaurantId: rid }).select('tableNumber label tableType isAc').sort({ tableNumber: 1 }).lean();
  console.log(`\nspots now (${all.length}):`);
  all.forEach((t) => console.log(`   #${String(t.tableNumber).padStart(2)}  ${(t.label || '').padEnd(16)} ${t.tableType}  ${t.isAc ? 'AC' : 'non-AC'}`));

  await mongoose.disconnect();
}

main().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
