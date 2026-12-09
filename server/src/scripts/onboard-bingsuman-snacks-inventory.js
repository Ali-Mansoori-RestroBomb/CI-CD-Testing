/**
 * BINGSU MAN — add the fried-snacks board to both Mira Road outlets, and stand
 * up the stock room: 3 suppliers and 36 ingredients ready for inventory v2.
 *
 * Both outlets carry the identical catalogue, as they did at onboarding, so
 * everything here is written twice — once per outlet, with its own supplier and
 * ingredient rows (Supplier and Ingredient are both per-restaurant).
 *
 * THIS SCRIPT DOES NOT TOUCH THE v2 FLAG. Cutover is two existing CLIs, in this
 * order, run per outlet AFTER this one:
 *     node src/scripts/migrate-inventory-v2.js <rid>
 *     node src/scripts/set-inventory-v2-flag.js <rid> on
 * `migrate-inventory-v2.js` REFUSES to run against an outlet whose flag is
 * already set, so the order is not a preference. Run both from a checkout that
 * carries c3e34c242 (the unit-family guard) — `fixes-and-enhancement` does not
 * have it and `set-inventory-v2-flag.js` imports `canConvertUnit` from there.
 *
 * EVERY UNIT IS kg, litre OR piece, AND THAT IS NOT A STYLE CHOICE. `familyOf`
 * in unitConvert.js matches a family by its BASE name, so those three are the
 * only units that convert: an ingredient held in `g` has no family at all, its
 * entry options collapse to `['g']`, and a recipe line written in kg against it
 * is silently counted as grams. Nothing here holds stock in a sub-unit.
 *
 * FOUR BOARD NAMES COLLIDE ACROSS TWO SECTIONS and are qualified here:
 * "Peri Peri Cheese", "Chipotle Cheese", "Tandoori Cheese" and "Jalapeños" each
 * appear under BOTH French Fries and Mozzarella Cheese Stick at ₹130. On the
 * board the column header disambiguates them; on a till and a KOT slip it does
 * not, and a kitchen reading "Jalapeños x2" cannot tell fries from cheese
 * sticks. Each carries its board text in `board` so the change is visible and
 * reversible. Everything else is verbatim.
 *
 * OPENING STOCK IS ZERO AND SO IS EVERY PAR AND COST — none was supplied. The
 * owner counts in on the stock screen; the brain's par suggester fills pars
 * from real usage later. A made-up par would fire reorder alerts on fiction.
 *
 *   node src/scripts/onboard-bingsuman-snacks-inventory.js            # DRY RUN
 *   node src/scripts/onboard-bingsuman-snacks-inventory.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import Supplier from '../models/Supplier.js';
import { entryUnitOptions, subUnitFor } from '../utils/unitConvert.js';

const APPLY = process.argv.includes('--apply');
const __dirname = dirname(fileURLToPath(import.meta.url));
const SLUGS = ['bingsuman-jangid', 'bingsuman-cinemax'];

async function run() {
  const DATA = JSON.parse(readFileSync(join(__dirname, 'bingsuman-snacks.data.json'), 'utf8'));

  // Guard the unit rule before a single write — see the header.
  // NOT canConvertUnit(u, u): that is true for EVERY unit (a unit always
  // converts to itself) and would assert nothing. What has to hold is that the
  // stock unit is a family BASE, which is exactly what gives it a second entry
  // option — entryUnitOptions('kg') is ['g','kg'], entryUnitOptions('g') is
  // ['g'] alone. 'piece' is a base whose family has no sub-unit, so it is
  // checked by name.
  const hasFamily = (u) => u === subUnitFor(u) ? u === 'piece' : entryUnitOptions(u).length > 1;
  const badUnits = DATA.ingredients.filter((i) => !hasFamily(i.unit));
  if (badUnits.length) throw new Error(`stock units with no conversion family (use kg / litre / piece): ${badUnits.map((i) => `${i.name}(${i.unit})`).join(', ')}`);

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m' : '\x1b[33mdry run — nothing will be written\x1b[0m');
  console.log(`\n${DATA.menu.length} menu items · ${DATA.suppliers.length} suppliers · ${DATA.ingredients.length} ingredients · per outlet`);

  const renamed = DATA.menu.filter((m) => m.board);
  console.log(`\nboard name -> till name (${renamed.length} qualified; everything else verbatim):`);
  for (const m of renamed) console.log(`  ${m.category.padEnd(24)} "${m.board}"  ->  "${m.name}"`);

  for (const slug of SLUGS) {
    const r = await Restaurant.findOne({ slug }).lean();
    if (!r) throw new Error(`restaurant ${slug} not found`);
    const rid = r._id;
    console.log(`\n--- ${r.name} (${rid}) ---`);
    console.log(`  inventory feature=${r.plan?.featureOverrides?.inventory} · flags.inventoryV2=${r.flags?.inventoryV2} (untouched here)`);

    // ---- menu -------------------------------------------------------------
    let mAdd = 0, mSkip = 0;
    for (const m of DATA.menu) {
      const exists = await MenuItem.findOne({ restaurantId: rid, name: m.name, category: m.category }).lean();
      if (exists) { mSkip++; continue; }
      if (APPLY) {
        await MenuItem.create({
          restaurantId: rid, category: m.category, name: m.name, price: m.price,
          ...(m.description ? { description: m.description } : {}),
          isVeg: true, isAvailable: true, sortOrder: m.sortOrder, courseOrder: m.course,
        });
      }
      mAdd++;
    }
    const cats = [...new Set(DATA.menu.map((m) => m.category))];
    console.log(`  menu      : ${mAdd} ${APPLY ? 'created' : 'to create'} / ${mSkip} already there  (${cats.join(', ')})`);

    // ---- suppliers --------------------------------------------------------
    const supplierId = {};
    let sAdd = 0, sSkip = 0;
    for (const name of DATA.suppliers) {
      const exists = await Supplier.findOne({ restaurantId: rid, name }).lean();
      if (exists) { supplierId[name] = exists._id; sSkip++; continue; }
      if (APPLY) { const s = await Supplier.create({ restaurantId: rid, name, isActive: true }); supplierId[name] = s._id; }
      sAdd++;
    }
    console.log(`  suppliers : ${sAdd} ${APPLY ? 'created' : 'to create'} / ${sSkip} already there  (${DATA.suppliers.join(', ')})`);

    // ---- ingredients ------------------------------------------------------
    let iAdd = 0, iSkip = 0;
    const idsBySupplier = {};
    for (const ing of DATA.ingredients) {
      const exists = await Ingredient.findOne({ restaurantId: rid, name: ing.name }).lean();
      if (exists) { iSkip++; (idsBySupplier[ing.supplier] ||= []).push(exists._id); continue; }
      if (APPLY) {
        const doc = await Ingredient.create({
          restaurantId: rid, name: ing.name, unit: ing.unit, category: ing.category,
          supplierId: supplierId[ing.supplier] ?? undefined,
          currentStock: 0, minimumStock: 0, costPerUnit: 0,
          kind: 'bought', isPackaging: false, isActive: true,
        });
        (idsBySupplier[ing.supplier] ||= []).push(doc._id);
      }
      iAdd++;
    }
    // Supplier.items is the reverse link the purchasing screens read.
    if (APPLY) {
      for (const [name, ids] of Object.entries(idsBySupplier)) {
        if (supplierId[name]) await Supplier.updateOne({ _id: supplierId[name] }, { $set: { items: ids } });
      }
    }
    const byCat = DATA.ingredients.reduce((m, i) => ((m[i.category] = (m[i.category] || 0) + 1), m), {});
    console.log(`  ingredients: ${iAdd} ${APPLY ? 'created' : 'to create'} / ${iSkip} already there`);
    console.log(`    ${Object.entries(byCat).map(([c, n]) => `${c} ${n}`).join(' · ')}`);
    console.log(`    units: ${[...new Set(DATA.ingredients.map((i) => i.unit))].join(', ')} — all convertible · stock 0 · par 0 · cost 0`);
  }

  console.log('\n==================================');
  if (APPLY) {
    console.log('DONE — menu, suppliers and ingredients written to BOTH outlets.');
    console.log('\nNEXT, per outlet, from a checkout carrying c3e34c242:');
    for (const s of SLUGS) console.log(`  # ${s}`);
    console.log('  node src/scripts/migrate-inventory-v2.js <rid>      # copies ingredients into ingredients_v2');
    console.log('  node src/scripts/set-inventory-v2-flag.js <rid> on  # then, and only then, the flag');
  } else {
    console.log('FLAGS:');
    console.log('  • "Pristine" is listed between the chocolates on Arif\'s sheet with no unit —');
    console.log('    it reads like a brand. Created as an ingredient in kg; say the word if it is');
    console.log('    a supplier heading instead and it goes.');
    console.log('  • Korean Corn Dogs are created isVeg=true like the rest of the card — the board');
    console.log('    carries no non-veg mark. Confirm before any of them ships with a sausage.');
    console.log('  • "London Strawberry" / "Brownie Strawberry" / "Strawberry Cream" at ₹160 came');
    console.log('    with no section; filed under Ice Cream Bowls, whose ₹160 band they match.');
    console.log('  • Spellings normalised from the supplier sheet: BROWINE->Brownie,');
    console.log('    HASULNUT->Hazelnut, CORNFLOWER->Cornflour, FRENCH FIRES->French Fries,');
    console.log('    MOZZRELA->Mozzarella, MUSTURD->Mustard, JALPANO->Jalapeño, WIP->Whipping,');
    console.log('    BISKIT/BISCUT->Biscuit, MILK MAID->Milkmaid.');
    console.log('  • Mozzarella Cheese Stick is held in `piece` (the kitchen counts 5 per serve),');
    console.log('    everything else in kg or litre. No pack sizes were given, so purchase units');
    console.log('    are unset — the owner can add "1 kg bag = 40 pieces" on the stock screen.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('==================================');
  await mongoose.disconnect();
}
run().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
