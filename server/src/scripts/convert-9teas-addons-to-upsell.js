/**
 * 9 Teas: convert product-style "Add-ons" (Coca Cola, Chai, Water, toasts…)
 * into owner-curated UPSELL LINKS (MenuItem.upsellItemIds) and remove them
 * from modifierGroups.
 *
 * Why: as add-ons they multiply with the item quantity (2 burgers forced
 * 2 Cokes), hide from item-wise sales, and skip their own inventory. As
 * upsell links they show in the same POS add-on sheet ("Goes well with")
 * but each pick is its own order line.
 *
 * Audit (2026-07-15, all 4 branches identical): 59 items carry add-on
 * groups; 100% of the options are products; every one maps to an existing
 * menu item at the exact same price.
 *
 * DRY-RUN by default — prints the full plan, writes NOTHING.
 *   node src/scripts/convert-9teas-addons-to-upsell.js              # all 4 branches, dry-run
 *   node src/scripts/convert-9teas-addons-to-upsell.js 9teas        # one branch, dry-run
 *   node src/scripts/convert-9teas-addons-to-upsell.js --apply      # write all branches
 *   node src/scripts/convert-9teas-addons-to-upsell.js 9teas --apply
 *
 * Rules:
 *   - Only options whose label maps to a real menu item are converted; an
 *     unmapped label is left in place (and reported) — never dropped blind.
 *   - upsellItemIds is a deduped union, capped at 6 (warned when clipped).
 *   - Groups that empty out are removed; an item with no groups left gets
 *     modifierGroups unset. Idempotent — a second run finds nothing to do.
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const SLUGS = ['9teas', '9teas-vasai', '9teas-nalasopara', '9teas-virar'];

// Add-on option label → menu item name (exact, case-insensitive).
// Labels that equal the item name 1:1 don't need an entry.
const LABEL_TO_ITEM_NAME = {
  'Coca Cola': 'Thanda Bole Toh Coca Cola (250 ml)',
  'Chai': 'Desi Cutting',
  'Water': 'Water 500ml',
  'Cranberry': 'Cranberry Beer',
};

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const slugArg = args.find((a) => !a.startsWith('--'));
const slugs = slugArg ? [slugArg] : SLUGS;

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
console.log(`DB: ${mongoose.connection.name} | mode: ${apply ? 'APPLY' : 'DRY-RUN (no writes)'}\n`);

for (const slug of slugs) {
  const rest = await db.collection('restaurants').findOne({ slug }, { projection: { _id: 1, name: 1 } });
  if (!rest) { console.error(`✗ no restaurant with slug ${slug}`); continue; }
  console.log(`── ${rest.name} (${slug}) ──`);

  const allItems = await db.collection('menuitems')
    .find({ restaurantId: rest._id })
    .project({ name: 1, price: 1, modifierGroups: 1, upsellItemIds: 1 })
    .toArray();
  const byName = new Map(allItems.map((i) => [i.name.trim().toLowerCase(), i]));
  const resolve = (label) => {
    const target = (LABEL_TO_ITEM_NAME[label.trim()] || label).trim().toLowerCase();
    return byName.get(target) || null;
  };

  let converted = 0, linksAdded = 0, unmappedTotal = 0, clipped = 0;
  const unmappedLabels = new Set();

  for (const item of allItems) {
    const groups = item.modifierGroups || [];
    if (!groups.length) continue;

    const links = new Set((item.upsellItemIds || []).map(String));
    const keptGroups = [];
    let changed = false;

    for (const g of groups) {
      const keptOptions = [];
      for (const opt of g.options || []) {
        const target = resolve(opt.label || '');
        if (target && String(target._id) !== String(item._id)) {
          const priceMatch = Number(target.price) === Number(opt.priceAdjust);
          if (!priceMatch) {
            console.log(`  ~ price drift on "${item.name}": add-on ${opt.label} +${opt.priceAdjust} vs item ₹${target.price} — linking anyway (item price wins at POS)`);
          }
          links.add(String(target._id));
          changed = true;
        } else {
          if (target) console.log(`  ~ "${item.name}": option ${opt.label} maps to itself — kept as add-on`);
          else unmappedLabels.add(opt.label || '(blank)');
          keptOptions.push(opt);
        }
      }
      if (keptOptions.length) keptGroups.push({ ...g, options: keptOptions });
    }

    if (!changed) continue;

    let linkArr = [...links];
    if (linkArr.length > 6) { clipped += 1; linkArr = linkArr.slice(0, 6); }
    const setStage = { upsellItemIds: linkArr.map((id) => new mongoose.Types.ObjectId(id)) };
    if (keptGroups.length) setStage.modifierGroups = keptGroups;
    const ops = keptGroups.length
      ? { $set: setStage }
      : { $set: setStage, $unset: { modifierGroups: 1 } };

    converted += 1;
    linksAdded += linkArr.length;
    const linkNames = linkArr.map((id) => allItems.find((i) => String(i._id) === id)?.name || id);
    console.log(`  ${apply ? '✔' : '→'} ${item.name}: upsell [${linkNames.join(', ')}]${keptGroups.length ? ` · keeps ${keptGroups.reduce((s, g) => s + g.options.length, 0)} unmapped add-on(s)` : ' · add-ons removed'}`);

    if (apply) {
      await db.collection('menuitems').updateOne({ _id: item._id }, ops);
    }
  }

  unmappedTotal = unmappedLabels.size;
  console.log(`  Summary: ${converted} items converted, ${linksAdded} links, ${clipped} clipped at 6, unmapped labels: ${unmappedTotal ? [...unmappedLabels].join(', ') : 'none'}\n`);
}

await mongoose.disconnect();
console.log(apply ? 'DONE — changes written.' : 'DRY-RUN complete — nothing was written. Re-run with --apply to convert.');
