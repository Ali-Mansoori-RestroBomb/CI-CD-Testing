/**
 * Photos for the fried-snacks board at both Bingsu Man outlets, plus the
 * `fastPos.showImages` switch that makes the POS actually render them.
 *
 * WHERE THESE PHOTOS COME FROM, SAID PLAINLY: they are crops of the owner's
 * own backlit menu board, photographed on a phone — not product shots. They
 * are white-balanced out of the board's magenta cast and squared, and one or
 * two still carry a sliver of board text at the edge. They are good enough for
 * a POS tile, whose whole job is "the cashier recognises the dish in a rush",
 * and they are plainly better than the coloured-letter placeholder. They are
 * NOT good enough for the customer PWA's dish cards or anything printed.
 * Replace them with real shots when there are any.
 *
 * ONE PHOTO PER SECTION, NOT PER DISH, because that is what the board gives:
 * the five Twisters differ by seasoning, not by appearance, and the board
 * photographs the section once. Five identical tiles in a row is the honest
 * outcome; a different stock image per flavour would be a lie.
 *
 * The three ₹160 strawberry bowls are NOT covered — the board has no photo of
 * them, so they keep the letter placeholder.
 *
 * ONE UPLOAD, BOTH OUTLETS: same brand, same artwork, so the R2 objects are
 * shared under menu/bingsuman/ exactly as add-bingsuman-images.js did. (The
 * opposite of Benne Podi, where two branches sell dishes with the same NAMES
 * and each needed its own prefix or they would have overwritten each other.)
 *
 *   node src/scripts/add-bingsuman-snack-images.js            # DRY RUN
 *   node src/scripts/add-bingsuman-snack-images.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync, existsSync } from 'node:fs';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const SLUGS = ['bingsuman-jangid', 'bingsuman-cinemax'];
const SRC = '/private/tmp/claude-501/-Users-dashdub-Documents-SaaS-restrobomb-nosync/'
  + '25a24e38-f1b4-4072-93a2-215e40b18b40/scratchpad/bingsu_crops';

/** category -> the one board photo that section is shot with. */
const BY_CATEGORY = {
  'Twister Potato': 'twister',
  'Korean Corn Dog': 'corndog',
  'French Fries': 'fries',
  'Mozzarella Cheese Stick': 'cheesestick',
};

async function run() {
  for (const stem of Object.values(BY_CATEGORY)) {
    if (!existsSync(`${SRC}/${stem}.jpg`)) throw new Error(`missing crop ${SRC}/${stem}.jpg`);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m' : '\x1b[33mdry run — nothing will be written\x1b[0m');

  // 1. upload once, reuse at both outlets
  const url = {};
  for (const [cat, stem] of Object.entries(BY_CATEGORY)) {
    const key = `menu/bingsuman/section-${stem}.jpg`;
    if (APPLY) {
      url[cat] = await putPublicObject({ key, body: readFileSync(`${SRC}/${stem}.jpg`), contentType: 'image/jpeg' });
    } else {
      url[cat] = `(would upload ${key})`;
    }
    console.log(`  ${cat.padEnd(24)} ${url[cat]}`);
  }

  // 2. attach + flip the switch
  for (const slug of SLUGS) {
    const r = await Restaurant.findOne({ slug }).lean();
    if (!r) throw new Error(`restaurant ${slug} not found`);
    console.log(`\n--- ${r.name} ---`);

    let set = 0, already = 0;
    for (const [cat, u] of Object.entries(url)) {
      const items = await MenuItem.find({ restaurantId: r._id, category: cat }).lean();
      for (const it of items) {
        if (it.imageUrl) { already++; continue; }
        if (APPLY) await MenuItem.updateOne({ _id: it._id }, { $set: { imageUrl: u } });
        set++;
      }
      console.log(`  ${cat.padEnd(24)} ${items.length} item(s)`);
    }
    console.log(`  photos: ${set} ${APPLY ? 'set' : 'to set'} / ${already} already had one`);

    const before = r.settings?.fastPos?.showImages === true;
    if (APPLY && !before) await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.fastPos.showImages': true } });
    console.log(`  settings.fastPos.showImages: ${before} -> ${APPLY ? 'true' : 'true (would)'}`);

    const left = await MenuItem.countDocuments({ restaurantId: r._id, imageUrl: { $in: [null, ''] } });
    const total = await MenuItem.countDocuments({ restaurantId: r._id });
    console.log(`  after this: ${total - (APPLY ? left : left - set)}/${total} items have a photo`);
  }

  console.log('\n==================================');
  console.log(APPLY ? 'DONE' : '--- DRY RUN. Re-run with --apply.');
  console.log('Still without a photo: London Strawberry, Brownie Strawberry, Strawberry Cream');
  console.log('(the board has no shot of them). showImages renders a coloured letter for those.');
  console.log('==================================');
  await mongoose.disconnect();
}
run().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
