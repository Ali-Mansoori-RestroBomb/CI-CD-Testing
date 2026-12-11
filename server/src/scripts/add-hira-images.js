/**
 * Attach representative veg stock images to Hira Sandwich's menu (per category).
 * Royalty-free Unsplash photos (commercial-use) — representative stock, owner can replace.
 *
 *   node src/scripts/add-hira-images.js --apply
 *   node src/scripts/add-hira-images.js --apply --force
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a310cba598b5cea2cb93860'; // Hira Sandwich

const U = (id) => `https://images.unsplash.com/photo-${id}?w=1000&q=80&fit=crop&fm=jpg`;
const CATEGORY_IMAGES = {
  'Sandwich': U('1627754468549-6ed1a4813a53'),
  'Masala Toast': U('1619193100179-af4cc742ed3e'),
  'Butter Toast': U('1723475763043-6a2baa412011'),
  'Grilled Sandwich': U('1528736235302-52922df5c122'),
  'Slice': U('1723475763043-6a2baa412011'),
};
const keyForUrl = (url) => `menu/hira/${url.match(/photo-([a-z0-9-]+)/i)?.[1] || 'img'}.jpg`;

async function run() {
  if (!isR2Active() && !isDoActive()) { console.error('No object storage configured.'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  console.log(`\n🖼  Hira images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  const urlCache = {};
  for (const src of new Set(Object.values(CATEGORY_IMAGES))) {
    const key = keyForUrl(src);
    if (!APPLY) { console.log(`  WOULD UPLOAD ${key}`); urlCache[src] = `(r2)/${key}`; continue; }
    const res = await fetch(src);
    if (!res.ok) { console.error(`  FETCH FAIL ${res.status} ${src}`); process.exit(1); }
    const body = Buffer.from(await res.arrayBuffer());
    urlCache[src] = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    console.log(`  UPLOADED ${key} (${body.length} bytes)`);
  }
  console.log('');
  let set = 0;
  for (const [category, src] of Object.entries(CATEGORY_IMAGES)) {
    const filter = { restaurantId: rid, category };
    if (!FORCE) filter.$or = [{ imageUrl: { $exists: false } }, { imageUrl: null }, { imageUrl: '' }];
    const all = await MenuItem.countDocuments({ restaurantId: rid, category });
    if (APPLY) { const r = await MenuItem.updateMany(filter, { $set: { imageUrl: urlCache[src] } }); console.log(`  [${category}] set ${r.modifiedCount}/${all}`); set += r.modifiedCount; }
    else { const n = await MenuItem.countDocuments(filter); console.log(`  [${category}] would set ${n}/${all}`); set += n; }
  }
  console.log(`\n${APPLY ? 'Set' : 'Would set'} images on ${set} items.`);
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
