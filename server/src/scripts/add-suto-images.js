/**
 * Attach representative stock dish images to SUTO Coffee's menu (per category).
 * Royalty-free Unsplash photos (commercial-use) — representative stock, NOT the
 * cafe's actual plating; owner can replace any from the dashboard.
 *
 *   node src/scripts/add-suto-images.js            # DRY RUN
 *   node src/scripts/add-suto-images.js --apply    # download → R2 → write imageUrl
 *   node src/scripts/add-suto-images.js --apply --force   # overwrite existing
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a3107d0c8ff0abe020206ee'; // SUTO Coffee

const U = (id) => `https://images.unsplash.com/photo-${id}?w=1000&q=80&fit=crop&fm=jpg`;
const CATEGORY_IMAGES = {
  'Burger': U('1586190848861-99aa4a171e90'),
  'Bao': U('1777919951916-8e25234b14d1'),
  'Sandwich': U('1528735602780-2552fd46c7af'),
  'Maggi': U('1628610688436-e635552020fc'),
  'Fries': U('1615485290836-4ebcebf44aaf'),
  'Saucey Fries': U('1615485290836-4ebcebf44aaf'),
  'Nachos': U('1680350681703-5879c3be90d3'),
  'Wrap & Rolls': U('1761315414057-21d6bd6ca801'),
  'Garlic Bread': U('1556008531-57e6eefc7be4'),
  'Jain Cheese Bread': U('1556008531-57e6eefc7be4'),
  'Pasta': U('1734769774783-78ddeed93751'),
  'Pizza': U('1574071318508-1cdbab80d002'),
  'Brownie': U('1515037893149-de7f840978e2'),
};
const keyForUrl = (url) => `menu/suto/${url.match(/photo-([a-z0-9-]+)/i)?.[1] || 'img'}.jpg`;

async function run() {
  if (!isR2Active() && !isDoActive()) { console.error('No object storage configured.'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  console.log(`\n🖼  SUTO menu images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  const urlCache = {};
  for (const src of new Set(Object.values(CATEGORY_IMAGES))) {
    const key = keyForUrl(src);
    if (!APPLY) { console.log(`  WOULD UPLOAD  ${key}`); urlCache[src] = `(r2)/${key}`; continue; }
    const res = await fetch(src);
    if (!res.ok) { console.error(`  FETCH FAIL ${res.status} ${src}`); process.exit(1); }
    const body = Buffer.from(await res.arrayBuffer());
    urlCache[src] = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    console.log(`  UPLOADED  ${key}  (${body.length} bytes)`);
  }

  console.log('');
  let set = 0;
  for (const [category, src] of Object.entries(CATEGORY_IMAGES)) {
    const filter = { restaurantId: rid, category };
    if (!FORCE) filter.$or = [{ imageUrl: { $exists: false } }, { imageUrl: null }, { imageUrl: '' }];
    const all = await MenuItem.countDocuments({ restaurantId: rid, category });
    if (APPLY) {
      const r = await MenuItem.updateMany(filter, { $set: { imageUrl: urlCache[src] } });
      console.log(`  [${category}] set on ${r.modifiedCount}/${all}`);
      set += r.modifiedCount;
    } else {
      const n = await MenuItem.countDocuments(filter);
      console.log(`  [${category}] would set on ${n}/${all}`);
      set += n;
    }
  }
  console.log(`\n${APPLY ? 'Set' : 'Would set'} images on ${set} items.`);
  if (!APPLY) console.log('Representative stock images. Re-run with --apply.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
