/**
 * Attach representative stock dish images to K-Town's menu (per category).
 * Images are royalty-free Unsplash photos (commercial-use, no attribution) —
 * representative stock, NOT the cafe's actual dishes. Owner can replace any
 * image from the dashboard.
 *
 * Downloads each category image once, uploads to R2 (object storage), then sets
 * imageUrl on every K-Town MenuItem in that category (skips items that already
 * have an imageUrl unless --force).
 *
 *   node src/scripts/add-ktown-images.js            # DRY RUN
 *   node src/scripts/add-ktown-images.js --apply    # download → R2 → write imageUrl
 *   node src/scripts/add-ktown-images.js --apply --force   # overwrite existing imageUrls
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a3101325da7ee4544d738d7'; // K-Town

// category → Unsplash source image (royalty-free, commercial use)
const CATEGORY_IMAGES = {
  'Momo': 'https://images.unsplash.com/photo-1523905330026-b8bd1f5f320e?w=1000&q=80&fit=crop&fm=jpg',
  'Premium Momo': 'https://images.unsplash.com/photo-1523905330026-b8bd1f5f320e?w=1000&q=80&fit=crop&fm=jpg',
  'Dim Sum': 'https://images.unsplash.com/photo-1496116218417-1a781b1c416c?w=1000&q=80&fit=crop&fm=jpg',
  'Hot Dog': 'https://images.unsplash.com/photo-1698805808756-923b189f85d9?w=1000&q=80&fit=crop&fm=jpg',
  'Corn Dog': 'https://images.unsplash.com/photo-1768192809448-3c1b15df766b?w=1000&q=80&fit=crop&fm=jpg',
};

// stable R2 keys (one upload per distinct source, reused across categories)
function keyForUrl(url) {
  const id = url.match(/photo-([a-z0-9-]+)/i)?.[1] || 'img';
  return `menu/ktown/${id}.jpg`;
}

async function run() {
  if (!isR2Active() && !isDoActive()) {
    console.error('No object storage configured (R2_* / DO_SPACES_*). Aborting.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);

  console.log(`\n🖼  K-Town menu images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  // 1. Upload each distinct source image to R2 once → public URL
  const urlCache = {}; // sourceUrl → hostedUrl
  for (const src of new Set(Object.values(CATEGORY_IMAGES))) {
    const key = keyForUrl(src);
    if (!APPLY) { console.log(`  WOULD UPLOAD  ${key}  ⟵  ${src.split('?')[0]}`); urlCache[src] = `(r2)/${key}`; continue; }
    const res = await fetch(src);
    if (!res.ok) { console.error(`  FETCH FAIL ${res.status} for ${src}`); process.exit(1); }
    const body = Buffer.from(await res.arrayBuffer());
    const hosted = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    urlCache[src] = hosted;
    console.log(`  UPLOADED  ${key}  →  ${hosted}  (${body.length} bytes)`);
  }

  // 2. Set imageUrl per category
  console.log('');
  let set = 0, skipped = 0;
  for (const [category, src] of Object.entries(CATEGORY_IMAGES)) {
    const filter = { restaurantId: rid, category };
    if (!FORCE) filter.$or = [{ imageUrl: { $exists: false } }, { imageUrl: null }, { imageUrl: '' }];
    const items = await MenuItem.find(filter).select('name imageUrl').lean();
    const all = await MenuItem.countDocuments({ restaurantId: rid, category });
    if (!items.length) { console.log(`  [${category}] ${all} items — all already have images, skipping`); skipped += all; continue; }
    if (APPLY) {
      const r = await MenuItem.updateMany(filter, { $set: { imageUrl: urlCache[src] } });
      console.log(`  [${category}] set imageUrl on ${r.modifiedCount}/${all} items`);
      set += r.modifiedCount;
    } else {
      console.log(`  [${category}] would set imageUrl on ${items.length}/${all} items: ${items.map((i) => i.name).join(', ')}`);
      set += items.length;
    }
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`${APPLY ? 'Set' : 'Would set'} images on ${set} items (${skipped} skipped).`);
  if (!APPLY) console.log('Note: representative stock images. Re-run with --apply to commit.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
