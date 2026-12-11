/**
 * Take & Treat (Bhayandar) — lay out the floor: dining hall, takeaway, outside.
 *
 *    1-25   Dining     labelled Table 1-25   (tables 1-4 already exist)
 *   26-55   Takeaway   labelled T1-T30
 *   56-73   Outside    labelled O1-O18
 *
 * Owner's ask 2026-10-12: 25 dining, 30 takeaway, 18 outside. All non-AC
 * (isAc=false — the store has one price zone).
 *
 * The area name goes in `Table.floorOrWing`, which the spot map groups by (with
 * flags.spotMapAreaSections) and which service-area printer routing reads.
 *
 * Existing tables 1-4 get floorOrWing='Dining' and NOTHING else — their qrToken is
 * never regenerated, those QR codes may already be printed. The counter row
 * (tableType 'counter', number 0) is left alone.
 *
 * plan.tableLimitOverride is already 100 on this store, so nothing to raise; the
 * script still checks and refuses if it is below the new total.
 *
 * Re-running is safe: existing spot numbers are skipped, not recreated.
 *
 *   node src/scripts/setup-takeandtreat-floor-plan.js            # DRY RUN
 *   node src/scripts/setup-takeandtreat-floor-plan.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a7d64c3be2a9c8b5e8c8af3';
const EXPECTED_NAME = /take\s*(and|&)\s*treat/i;

/** from..to inclusive. `label` is a function of the spot number. */
const PLAN = [
  { area: 'Dining', from: 1, to: 25, label: (n) => `Table ${n}` },
  { area: 'Takeaway', from: 26, to: 55, label: (n) => `T${n - 25}` },
  { area: 'Outside', from: 56, to: 73, label: (n) => `O${n - 55}` },
];

const TOTAL = PLAN[PLAN.length - 1].to;

function blockFor(n) {
  return PLAN.find((b) => n >= b.from && n <= b.to) || null;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '*** APPLY ***\n' : 'dry run — nothing will be written\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  if (!EXPECTED_NAME.test(r.name || '')) {
    throw new Error(`${RID} is "${r.name?.trim()}", not Take & Treat — refusing.`);
  }
  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);

  const existing = await Table.find({ restaurantId: RID }).sort({ tableNumber: 1 }).lean();
  const byNumber = new Map(existing.filter((t) => t.tableType !== 'counter').map((t) => [Number(t.tableNumber), t]));
  console.log(`spots today: ${existing.length} (incl. counter)\n`);

  const strays = existing.filter((t) => t.tableType !== 'counter' && !blockFor(Number(t.tableNumber)));
  if (strays.length) {
    throw new Error(`${strays.length} existing spot(s) fall outside 1-${TOTAL}: ${strays.map((t) => t.tableNumber).join(', ')} — refusing rather than guessing.`);
  }

  console.log('━━ table limit ━━');
  const limitNow = r.plan?.tableLimitOverride ?? null;
  if (limitNow == null || Number(limitNow) < TOTAL + 1) {
    console.log(`  ${limitNow ?? '(unset)'} → ${TOTAL + 1}   ${APPLY ? '✓' : 'WOULD'}`);
    if (APPLY) await Restaurant.updateOne({ _id: RID }, { $set: { 'plan.tableLimitOverride': TOTAL + 1 } });
  } else {
    console.log(`  already ${limitNow} — leaving it`);
  }

  console.log('\n━━ flags.spotMapAreaSections ━━');
  if (r.flags?.spotMapAreaSections === true) {
    console.log('  already on');
  } else {
    console.log(`  ${r.flags?.spotMapAreaSections ?? 'unset'} → true   ${APPLY ? '✓' : 'WOULD'}`);
    if (APPLY) await Restaurant.updateOne({ _id: RID }, { $set: { 'flags.spotMapAreaSections': true } });
  }

  console.log('\n━━ spots ━━');
  let created = 0; let tagged = 0; let untouched = 0;
  for (const block of PLAN) {
    const made = []; const fixed = []; const kept = [];
    for (let n = block.from; n <= block.to; n++) {
      const row = byNumber.get(n);
      if (row) {
        if (row.floorOrWing === block.area) { kept.push(n); untouched++; continue; }
        fixed.push(n); tagged++;
        if (APPLY) await Table.updateOne({ _id: row._id }, { $set: { floorOrWing: block.area } });
      } else {
        made.push(n); created++;
        if (APPLY) {
          const token = generateTableToken();
          await Table.create({
            restaurantId: RID,
            tableType: 'dine_in',
            tableNumber: n,
            label: block.label(n),
            isAc: false,
            floorOrWing: block.area,
            qrToken: token,
            qrUrl: getQrUrlForToken(RID, token, r.slug),
            isActive: true,
            orderingEnabled: true,
            capacity: 4,
          });
        }
      }
    }
    const first = block.label(block.from); const last = block.label(block.to);
    console.log(`  ${block.area.padEnd(9)} ${`${block.from}-${block.to}`.padEnd(6)} ${first} … ${last}`.padEnd(46)
      + `new:${String(made.length).padStart(2)}  tagged:${String(fixed.length).padStart(2)}  already-ok:${kept.length}`);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${created} spot(s) created · ${tagged} existing spot(s) given an area · ${untouched} unchanged`);
  console.log(`  total after: ${byNumber.size + created} spots + counter`);
  console.log('  Existing QR codes untouched — no table needs a reprint.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
