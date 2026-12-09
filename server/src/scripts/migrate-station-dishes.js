/**
 * MenuItem.stationName → the station's own menuItemIds.
 *
 * Assigning a dish to a station used to be done from the menu item, and it never
 * worked: the value was never copied onto an order line, so neither the printer
 * router nor any kitchen board ever saw it. A station now names the dishes it
 * makes, from the Kitchen Stations editor. This carries the old intent across so
 * an owner who filled that field in gets what they meant.
 *
 *   node src/scripts/migrate-station-dishes.js            # audit only, no write
 *   node src/scripts/migrate-station-dishes.js --apply    # commit
 *
 * Idempotent: a dish already named by its station is not added twice, and a
 * stationName matching no station is REPORTED, never dropped — the owner may
 * have renamed the station, and guessing which one they meant is not this
 * script's business.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

export async function runMigration({ apply = false } = {}) {
  const out = { scanned: 0, moved: 0, unmatched: [] };

  const stores = await Restaurant.find(
    { 'settings.kitchen.stations.0': { $exists: true } },
    { name: 1, 'settings.kitchen.stations': 1 },
  ).lean();

  for (const store of stores) {
    const stations = store.settings.kitchen.stations;
    const tagged = await MenuItem.find(
      { restaurantId: store._id, stationName: { $nin: [null, ''] } },
      { name: 1, stationName: 1 },
    ).lean();
    if (!tagged.length) continue;
    out.scanned += tagged.length;

    // Build the additions per station index, so one save covers the store.
    const additions = new Map();
    for (const item of tagged) {
      const idx = stations.findIndex((s) => s.name === item.stationName);
      if (idx === -1) {
        out.unmatched.push(`${store.name}: "${item.name}" wants station "${item.stationName}", which does not exist`);
        continue;
      }
      const already = (stations[idx].menuItemIds || []).some((m) => String(m) === String(item._id));
      if (already) continue;
      if (!additions.has(idx)) additions.set(idx, []);
      additions.get(idx).push(item._id);
      out.moved += 1;
    }
    if (!additions.size) continue;

    console.log(`  ${store.name}: ${[...additions.entries()]
      .map(([idx, ids]) => `${stations[idx].name} +${ids.length}`).join(', ')}`);

    if (!apply) continue;
    const next = stations.map((s, idx) => ({
      ...s,
      menuItemIds: [...(s.menuItemIds || []), ...(additions.get(idx) || [])],
    }));
    await Restaurant.updateOne({ _id: store._id }, { $set: { 'settings.kitchen.stations': next } });
  }

  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}`);
  const out = await runMigration({ apply });
  for (const u of out.unmatched) console.log(`  ! ${u}`);
  console.log(`\n${out.scanned} tagged dish(es), ${out.moved} moved onto a station, ${out.unmatched.length} unmatched.`);
  if (!apply) console.log('Dry run — nothing written. Re-run with --apply to commit.');
  await mongoose.disconnect();
}
