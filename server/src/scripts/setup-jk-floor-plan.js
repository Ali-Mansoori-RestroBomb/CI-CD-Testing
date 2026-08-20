/**
 * Jalaram Kathiyawadi — lay out the floor: three halls plus a takeaway row.
 *
 *    1-20   Non-AC     isAc=false
 *   21-40   AC-1       isAc=true
 *   41-60   AC-2       isAc=true
 *   61-70   Takeaway   isAc=false, labelled T1-T10
 *
 * The hall name goes in `Table.floorOrWing`, which is what the service-area
 * printer routing reads (ServiceAreasCard derives its list from the tables
 * themselves — the names are never typed there, so they must match exactly).
 *
 * `isAc` is a SEPARATE axis and stays a boolean: it is the pricing zone, not the
 * hall. AC-1 and AC-2 are two halls sharing one zone, which is why both get
 * isAc=true. Nothing is priced differently today — this outlet has no
 * settings.zonePricing and not one of its 319 menu items carries a priceVariant —
 * so setting isAc changes no bill until somebody configures an AC markup.
 *
 * Three things this script also does, each of which the floor plan needs:
 *   plan.tableLimitOverride -> 70   The `custom` tier caps tables at 15 (they have
 *                                   12), so table 16 onwards would 403. Nothing
 *                                   else about the plan is touched.
 *   flags.spotMapAreaSections       Makes the spot map draw one section per hall
 *                                   instead of one "AC" block of 40 tiles.
 *   existing tables 1-12            Get floorOrWing='Non-AC' and NOTHING else.
 *                                   Their qrToken is never regenerated — those QR
 *                                   codes are printed and on the tables, and one
 *                                   of them had a live order when this was written.
 *
 * Re-running is safe: existing spot numbers are skipped, not recreated.
 *
 *   node src/scripts/setup-jk-floor-plan.js            # DRY RUN
 *   node src/scripts/setup-jk-floor-plan.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

/** from..to inclusive. `label` is a function of the spot number, or omitted. */
const PLAN = [
  { area: 'Non-AC', isAc: false, from: 1, to: 20, label: (n) => `Table ${n}` },
  { area: 'AC-1', isAc: true, from: 21, to: 40, label: (n) => `Table ${n}` },
  { area: 'AC-2', isAc: true, from: 41, to: 60, label: (n) => `Table ${n}` },
  { area: 'Takeaway', isAc: false, from: 61, to: 70, label: (n) => `T${n - 60}` },
];

const TOTAL = PLAN[PLAN.length - 1].to;

/** Which block a spot number belongs to, or null if it is outside the plan. */
function blockFor(n) {
  return PLAN.find((b) => n >= b.from && n <= b.to) || null;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  if (!EXPECTED_NAME.test(r.name || '')) {
    throw new Error(`${RID} is "${r.name?.trim()}", not Jalaram Kathiyawadi — refusing.`);
  }
  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);

  const existing = await Table.find({ restaurantId: RID }).sort({ tableNumber: 1 }).lean();
  const byNumber = new Map(existing.map((t) => [Number(t.tableNumber), t]));
  console.log(`spots today: ${existing.length}\n`);

  // A spot outside 1-70, or a counter-type row, is not something this script
  // planned for. Stop rather than half-apply a floor plan over it.
  const strays = existing.filter((t) => t.tableType !== 'counter' && !blockFor(Number(t.tableNumber)));
  if (strays.length) {
    throw new Error(
      `${strays.length} existing spot(s) fall outside 1-${TOTAL}: `
      + `${strays.map((t) => t.tableNumber).join(', ')}\n  Re-check before running — refusing rather than guessing.`,
    );
  }

  // ── 1. plan.tableLimitOverride ──────────────────────────────────────────────
  const limitNow = r.plan?.tableLimitOverride ?? null;
  console.log('━━ table limit ━━');
  if (limitNow != null && Number(limitNow) >= TOTAL) {
    console.log(`  already ${limitNow} — leaving it`);
  } else {
    console.log(`  ${limitNow ?? '(unset → custom tier cap of 15)'} → ${TOTAL}   ${APPLY ? '✓' : 'WOULD'}`);
    if (APPLY) await Restaurant.updateOne({ _id: RID }, { $set: { 'plan.tableLimitOverride': TOTAL } });
  }

  // ── 2. flags.spotMapAreaSections ────────────────────────────────────────────
  console.log('\n━━ flags.spotMapAreaSections ━━');
  if (r.flags?.spotMapAreaSections === true) {
    console.log('  already on');
  } else {
    console.log(`  false → true   ${APPLY ? '✓' : 'WOULD'}`);
    if (APPLY) await Restaurant.updateOne({ _id: RID }, { $set: { 'flags.spotMapAreaSections': true } });
  }

  // ── 3. the spots themselves ─────────────────────────────────────────────────
  console.log('\n━━ spots ━━');
  const slug = r.slug;
  let created = 0; let tagged = 0; let untouched = 0;

  for (const block of PLAN) {
    const made = []; const fixed = []; const kept = [];
    for (let n = block.from; n <= block.to; n++) {
      const row = byNumber.get(n);
      if (row) {
        // Existing spot: set the hall and nothing else. Never re-mint qrToken —
        // that QR is printed and stuck to the table.
        if (row.floorOrWing === block.area) { kept.push(n); untouched++; continue; }
        fixed.push(n); tagged++;
        if (APPLY) await Table.updateOne({ _id: row._id }, { $set: { floorOrWing: block.area } });
      } else {
        made.push(n); created++;
        if (APPLY) {
          const token = generateTableToken();
          await Table.create({
            restaurantId: RID,
            tableNumber: n,
            label: block.label(n),
            isAc: block.isAc,
            floorOrWing: block.area,
            qrToken: token,
            qrUrl: getQrUrlForToken(RID, token, slug),
          });
        }
      }
    }
    const span = `${block.from}-${block.to}`.padEnd(6);
    console.log(`  ${block.area.padEnd(9)} ${span} isAc=${String(block.isAc).padEnd(5)}`
      + `  new:${String(made.length).padStart(2)}  tagged:${String(fixed.length).padStart(2)}  already-ok:${kept.length}`);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${created} spot(s) created · ${tagged} existing spot(s) given a hall · ${untouched} unchanged`);
  console.log(`  total after: ${existing.filter((t) => t.tableType !== 'counter').length + created} spots`);
  console.log('  Existing QR codes untouched — no table needs a reprint.');
  console.log('  No pricing changed: no zonePricing, no priceVariants on this menu.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
