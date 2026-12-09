/**
 * Temporary printer reroute — for when a physical station/area printer is
 * down (network, hardware, whatever) and you need tickets landing somewhere
 * usable RIGHT NOW instead of waiting on a network fix.
 *
 * Live case this was built for: Jalaram Kathiyawadi, 2026-09-14. The Farshan
 * kitchen station (printerKey 'kot-farshan') and the Non-AC service area
 * (billPrinterKey/kotFallbackKey/kotCopyKeys entry 'area-non-ac') are both
 * failing with ECONNREFUSED to their LAN printers. Every order still gets a
 * safety-net copy on kot-kitchen (100% reliable), but the physical slip that
 * was supposed to land at the Farshan counter or the Non-AC area's own
 * printer never comes out. Rerouting both to a working key
 * (area-main-counter) gets a physical ticket out again without touching
 * code or waiting on the network.
 *
 * Only touches:
 *   - settings.kitchen.stations[] entries matching --station "<name>"
 *     (printerKey field)
 *   - settings.serviceAreas[] entries matching --area "<name>"
 *     (billPrinterKey, kotFallbackKey, and any kotCopyKeys entry equal to
 *     the area's OWN current kotFallbackKey — the area's dedicated copy,
 *     never touches kot-kitchen or any other area's copy key)
 *
 *   node src/scripts/reroute-printer-temp.js "Jalaram" \
 *     --station "Farshan" --area "Non-AC" --to area-main-counter        # dry run
 *   node src/scripts/reroute-printer-temp.js "Jalaram" \
 *     --station "Farshan" --area "Non-AC" --to area-main-counter --apply
 *
 * Either --station or --area alone is fine if only one needs rerouting.
 *
 * Rollback (restores every touched field to its original value):
 *   node src/scripts/reroute-printer-temp.js --rollback=<snapshot.json> --apply
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
const stationName = argv.find((a) => a.startsWith('--station='))?.split('=')[1]
  ?? (argv.includes('--station') ? argv[argv.indexOf('--station') + 1] : null);
const areaName = argv.find((a) => a.startsWith('--area='))?.split('=')[1]
  ?? (argv.includes('--area') ? argv[argv.indexOf('--area') + 1] : null);
const toKey = argv.find((a) => a.startsWith('--to='))?.split('=')[1]
  ?? (argv.includes('--to') ? argv[argv.indexOf('--to') + 1] : null);
const restaurantName = argv.find((a) => !a.startsWith('--') && a !== stationName && a !== areaName && a !== toKey);
const SNAPSHOT_DIR = process.env.RB_SNAPSHOT_DIR || '/tmp';

function fail(msg) { console.error(msg); process.exit(1); }

async function rollback(file) {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Rollback from ${file} — ${snap.restaurantName} (${snap._id}), taken ${snap.takenAt}`);
  if (!apply) { console.log('\nDry run. Re-run with --apply to restore.'); return; }
  const restaurant = await Restaurant.findById(snap._id);
  if (!restaurant) fail('Restaurant no longer exists.');
  if (snap.station) {
    const st = restaurant.settings.kitchen.stations.find((s) => s.name === snap.station.name);
    if (st) st.printerKey = snap.station.printerKey;
  }
  if (snap.area) {
    const ar = restaurant.settings.serviceAreas.find((a) => a.name === snap.area.name);
    if (ar) {
      ar.billPrinterKey = snap.area.billPrinterKey;
      ar.kotFallbackKey = snap.area.kotFallbackKey;
      ar.kotCopyKeys = snap.area.kotCopyKeys;
    }
  }
  restaurant.markModified('settings');
  await restaurant.save();
  console.log('Restored.');
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.db.databaseName}\n`);

  if (rollbackArg) { await rollback(rollbackArg.split('=')[1]); return; }
  if (!restaurantName) fail('Name the restaurant.');
  if (!stationName && !areaName) fail('Pass --station "<name>" and/or --area "<name>".');
  if (!toKey) fail('Pass --to <printerKey> — the working printer to reroute onto.');

  const restaurant = await Restaurant.findOne({
    name: new RegExp(restaurantName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
  });
  if (!restaurant) fail(`No restaurant matched: ${restaurantName}`);
  console.log(`restaurant: ${restaurant.name} (${restaurant._id})\n`);

  const snapshot = { takenAt: new Date().toISOString(), _id: String(restaurant._id), restaurantName: restaurant.name };
  let changed = false;

  if (stationName) {
    const st = (restaurant.settings?.kitchen?.stations || []).find((s) => s.name === stationName);
    if (!st) fail(`No kitchen station named "${stationName}".`);
    snapshot.station = { name: st.name, printerKey: st.printerKey };
    console.log(`Station "${st.name}": printerKey ${JSON.stringify(st.printerKey)} -> ${JSON.stringify(toKey)}`);
    if (apply) { st.printerKey = toKey; changed = true; }
  }

  if (areaName) {
    const ar = (restaurant.settings?.serviceAreas || []).find((a) => a.name === areaName);
    if (!ar) fail(`No service area named "${areaName}".`);
    const oldFallback = ar.kotFallbackKey;
    snapshot.area = {
      name: ar.name,
      billPrinterKey: ar.billPrinterKey,
      kotFallbackKey: ar.kotFallbackKey,
      kotCopyKeys: [...(ar.kotCopyKeys || [])],
    };
    console.log(`Area "${ar.name}": billPrinterKey ${JSON.stringify(ar.billPrinterKey)} -> ${JSON.stringify(toKey)}`);
    console.log(`Area "${ar.name}": kotFallbackKey ${JSON.stringify(ar.kotFallbackKey)} -> ${JSON.stringify(toKey)}`);
    const copyIdx = (ar.kotCopyKeys || []).indexOf(oldFallback);
    if (copyIdx !== -1) console.log(`Area "${ar.name}": kotCopyKeys[${copyIdx}] ${JSON.stringify(oldFallback)} -> ${JSON.stringify(toKey)}`);
    if (apply) {
      ar.billPrinterKey = toKey;
      ar.kotFallbackKey = toKey;
      if (copyIdx !== -1) ar.kotCopyKeys[copyIdx] = toKey;
      changed = true;
    }
  }

  if (!apply) { console.log('\nDry run — nothing written. Re-run with --apply.'); return; }
  if (!changed) { console.log('\nNothing to write.'); return; }

  const file = path.join(SNAPSHOT_DIR, `reroute-printer-${restaurant._id}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
  console.log(`\nRollback snapshot: ${file}`);

  restaurant.markModified('settings');
  await restaurant.save();
  console.log('Applied.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
