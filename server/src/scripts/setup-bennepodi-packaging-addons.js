/**
 * Benne Podi (both stores, matched by exact _id): dish add-ons and the slab
 * packaging charge, from the owner's card (2026-10-07).
 *
 *   node src/scripts/setup-bennepodi-packaging-addons.js                # dry run, writes nothing
 *   node src/scripts/setup-bennepodi-packaging-addons.js --apply        # add-ons only
 *   node src/scripts/setup-bennepodi-packaging-addons.js --apply --packaging
 *
 * --packaging needs the slab-charge server DEPLOYED first: an older server reads a
 * 'slab' preset as a flat ₹0 charge and its settings save strips the slabs.
 *
 * Add-ons are an optional "Add Ons" group (pick any, none required). A dish that
 * already has modifier groups is reported and skipped — never overwritten.
 * Packaging is two slab presets named "Packaging" (takeaway + delivery); an
 * existing preset named "Packaging" is reported and the store skipped.
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const STORES = [
  { id: '6a5efe7f43c533e4e5ea128d', label: 'BENNEPODI (Malad)', dose: ['Bengaluru Special', 'Davanagere Special', 'Set Dose'], idli: ['Idli & Tiffin'] },
  { id: '6abd10a9439ae90603cdb954', label: 'BENNEPODI Ahmedabad', dose: ['Bengaluru Dose', 'Set Dose'], idli: ['Idli & Vada'] },
];

// Sides that sit inside a dose category but are not a dose — no "add Sambar" on a sambar bowl.
const NOT_A_DISH = /^sambar bowl/i;

const opt = (id, label, priceAdjust) => ({ id, label, priceAdjust });
const DOSE_ADDONS = [
  opt('green-chutney', 'Green Chutney', 10),
  opt('peanut-garlic-chutney', 'Peanut Garlic Chutney', 10),
  opt('sambar', 'Sambar', 20),
];
const IDLI_ADDONS = [
  opt('green-liquid-chutney', 'Green Liquid Chutney', 10),
  opt('green-chutney', 'Green Chutney', 10),
  opt('peanut-garlic-chutney', 'Peanut Garlic Chutney', 10),
  opt('sambar', 'Sambar', 20),
];
const group = (options) => ({ id: 'add-ons', name: 'Add Ons', required: false, min: 0, max: options.length, options });

const SLABS = [
  [100, 10], [150, 15], [200, 20], [300, 30], [400, 40], [500, 50],
  [600, 60], [700, 70], [800, 80], [900, 90], [2000, 100],
].map(([upTo, amount]) => ({ upTo, amount }));
const packaging = (autoApplyTo) => ({ name: 'Packaging', type: 'slab', value: 0, slabs: SLABS, autoApplyTo, enabled: true });

const APPLY = process.argv.includes('--apply');
const PACKAGING = process.argv.includes('--packaging');

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
console.log(APPLY ? 'APPLYING' : 'DRY RUN — nothing is written', PACKAGING ? '(with packaging)' : '(add-ons only)');

for (const s of STORES) {
  const rid = new mongoose.Types.ObjectId(s.id);
  const r = await db.collection('restaurants').findOne({ _id: rid }, { projection: { name: 1, 'settings.charges': 1 } });
  if (!r) { console.log(`\n${s.label}: NOT FOUND — skipped`); continue; }
  console.log(`\n${r.name} (${s.id})`);

  for (const [cats, options, kind] of [[s.dose, DOSE_ADDONS, 'dose'], [s.idli, IDLI_ADDONS, 'idli']]) {
    const items = await db.collection('menuitems').find({ restaurantId: rid, category: { $in: cats } }).project({ name: 1, category: 1, modifierGroups: 1 }).toArray();
    const missing = cats.filter((c) => !items.some((i) => i.category === c));
    if (missing.length) console.log(`  ! no items in ${missing.join(', ')}`);
    const sides = items.filter((i) => NOT_A_DISH.test(i.name));
    if (sides.length) console.log(`  not a dish, skipped: ${sides.map((i) => i.name).join(', ')}`);
    const dishes = items.filter((i) => !NOT_A_DISH.test(i.name));
    const fresh = dishes.filter((i) => !(i.modifierGroups || []).length);
    const skipped = dishes.filter((i) => (i.modifierGroups || []).length);
    console.log(`  ${kind} add-ons → ${fresh.length} dishes in ${cats.join(' / ')}${skipped.length ? `; skipped (already have add-ons): ${skipped.map((i) => i.name).join(', ')}` : ''}`);
    for (const i of fresh) console.log(`    - ${i.category} · ${i.name}`);
    if (APPLY && fresh.length) {
      const res = await db.collection('menuitems').updateMany(
        { _id: { $in: fresh.map((i) => i._id) }, restaurantId: rid, $or: [{ modifierGroups: { $exists: false } }, { modifierGroups: { $size: 0 } }] },
        { $set: { modifierGroups: [group(options)], updatedAt: new Date() } },
      );
      console.log(`    written: ${res.modifiedCount}`);
    }
  }

  if (PACKAGING) {
    const existing = (r.settings?.charges || []).filter((c) => c.name === 'Packaging');
    if (existing.length) {
      console.log(`  packaging: a "Packaging" preset already exists — skipped: ${JSON.stringify(existing)}`);
    } else {
      console.log('  packaging: + Packaging slab (takeaway), + Packaging slab (delivery):', SLABS.map((x) => `≤${x.upTo}→${x.amount}`).join(' '));
      if (APPLY) {
        const res = await db.collection('restaurants').updateOne(
          { _id: rid, 'settings.charges.name': { $ne: 'Packaging' } },
          { $push: { 'settings.charges': { $each: [packaging('takeaway'), packaging('delivery')] } } },
        );
        console.log(`    written: ${res.modifiedCount}`);
      }
    }
  }
}

await mongoose.disconnect();
