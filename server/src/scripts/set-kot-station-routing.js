/**
 * Station-wise KOT routing (#30) is per-store opt-in — flags.kotStationRouting.
 * This audits every store and pins the flag: ON for the stores named on the
 * command line, explicitly OFF for everyone else.
 *
 *   node src/scripts/set-kot-station-routing.js                        # audit only, no write
 *   node src/scripts/set-kot-station-routing.js --apply "Sip & Kush"   # only that store keeps routing
 *
 * Only stores whose flag actually differs are written — the flag already defaults
 * to false, so a store that has never been touched needs no write to be off. The
 * audit line is printed for every store either way.
 *
 * Any station printerKey found on a store that ends up OFF is reported, not
 * deleted: the server ignores it while the flag is off, and an owner who
 * configured it should not silently lose the mapping.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const keep = argv.filter((a) => a !== '--apply').map((s) => s.trim().toLowerCase());

const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);
console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}`);
if (keep.length) console.log(`routing stays ON for: ${keep.join(', ')}\n`);

const stores = await Restaurant.find({}, { name: 1, flags: 1, 'settings.kitchen.stations': 1 }).lean();
const matches = (r) => keep.some((k) => String(r.name || '').toLowerCase().includes(k));

let on = 0, off = 0, stray = 0;
for (const r of stores) {
  const want = matches(r);
  const was = r.flags?.kotStationRouting === true;
  const mapped = (r.settings?.kitchen?.stations || []).filter((s) => s?.printerKey);

  if (mapped.length && !want) {
    stray += 1;
    console.log(`  ! ${r.name} has ${mapped.length} station(s) mapped to a printer — ` +
      `left in place, but ignored while routing is off: ` +
      mapped.map((s) => `${s.name}→${s.printerKey}`).join(', '));
  }

  if (apply && was !== want) {
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.kotStationRouting': want } });
  }
  if (want) {
    on += 1;
    console.log(`  ON  ${r.name}  ${was === want ? '(unchanged)' : '(was off)'}`);
  } else {
    off += 1;
    if (was) console.log(`  OFF ${r.name}  (was ON — turned off)`);
  }
}

console.log(`\n${on} store(s) with routing, ${off} on the normal single KOT, ${stray} carrying a stray printerKey.`);
if (!apply) console.log('Dry run — nothing written. Re-run with --apply to commit.');
await mongoose.disconnect();
