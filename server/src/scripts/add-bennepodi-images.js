/**
 * Attach BENNE PODI's OWN professional dish photos to its menu (per item, by
 * exact name). Source photos are large (15-23 MB) — each is downscaled with
 * macOS `sips` (max 1200px, q80 jpeg) to a temp file before R2 upload.
 *
 *   node src/scripts/add-bennepodi-images.js            # DRY RUN
 *   node src/scripts/add-bennepodi-images.js --apply
 *   node src/scripts/add-bennepodi-images.js --apply --force   # overwrite existing imageUrl
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a5efe7f43c533e4e5ea128d'; // Benne Podi
const SRC_DIR = '/Users/dashdub/Downloads/BennePodi(22553970)';
const TMP_DIR = '/private/tmp/bennepodi-img';

// exact MenuItem.name → source file (relative to SRC_DIR)
const IMAGE_MAP = {
  'Benne Plain Dose': 'Benne Plain Dosa.jpg',
  'Benne Masala Dose': 'Benne Masala Dosa.jpg',
  'Benne Podi Plain Dose': 'Benne Podi Plain Dosa.jpg',
  'Benne Podi Masala Dose': 'Benne Podi Masala Dosa.jpg',
  'Benne Garlic Roast': 'Benne Garlic Roast Dosa.jpg',
  'Garlic Masala Roast': 'Benne Garlic Roast Masala Dosa.jpg',
  'Sambar Bowl (150 ml)': 'Sambhar.jpg',
  'Idli Chutney (2 Pcs)': 'Idli [2 Pieces] (.jpg',
  'Thatte Idli': 'Thatte Idli [1 Piece].jpg',
  'Benne Thatte Idli': 'Benne Thatte Idli [1 Piece].jpg',
  'Ghee Podi Thatte Idli': 'Ghee Podi Thatte Idli [1 Piece].jpg',
  'Benne Idli': 'Benne Idli [1 Piece].jpg',
  'Ghee Podi Idli': 'Ghee Podi Idli [1 Piece].jpg',
  'Medu Wada': 'Medu Vada [2 Pieces].jpg',
  'Dal Vada': 'Dal Vada [2 Pieces].jpg',
  'Idli Sambar (2 Pcs)': 'Idli Sambar (2 Pieces).jpg',
  'Medu Vada Sambar': 'Medu Vada Dipped in Sambar [2 Pieces].jpg',
  'Curd Rice': 'Curd Rice.jpg',
  'Hot Filter Kaapi': 'Hot Filter Kaapi [150 ml].jpg',
  'Cold Filter Kaapi': 'Cold Filter Kaapi [150 ml]/Cold Filter Kaapi [150 ml]_.jpg',
  'Hot Black Filter Kaapi': 'Black Hot Filter Kaapi.jpg',
  'Cold Black Filter Kaapi': 'Black Cold Filter Kaapi.jpg',
  'Majjage (Masala Chaas)': 'Masala Chaas.jpg',
  'Pineapple Sheera': 'Pineapple Sheera.jpg',
  'Dahi Wada': 'Dahi Vada.jpg',
};

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function run() {
  if (!isR2Active() && !isDoActive()) { console.error('No object storage configured.'); process.exit(1); }
  if (!existsSync(TMP_DIR)) mkdirSync(TMP_DIR, { recursive: true });
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  console.log(`\n🖼  Benne Podi images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  let set = 0, missingFile = 0, missingItem = 0;
  for (const [name, rel] of Object.entries(IMAGE_MAP)) {
    const srcPath = `${SRC_DIR}/${rel}`;
    if (!existsSync(srcPath)) { console.log(`  ⚠ FILE MISSING  ${rel}`); missingFile++; continue; }

    const item = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (!item) { console.log(`  ⚠ ITEM MISSING  "${name}"`); missingItem++; continue; }
    if (item.imageUrl && !FORCE) { console.log(`  SKIP  ${name} (has image)`); continue; }

    const key = `menu/bennepodi/${slug(name)}.jpg`;
    if (!APPLY) { console.log(`  WOULD  ${name.padEnd(34)} ← ${basename(rel)}`); set++; continue; }

    // downscale big source → temp jpg
    const out = `${TMP_DIR}/${slug(name)}.jpg`;
    execFileSync('/usr/bin/sips', ['-Z', '1200', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', srcPath, '--out', out], { stdio: 'ignore' });
    const body = readFileSync(out);
    const url = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    await MenuItem.updateOne({ _id: item._id }, { $set: { imageUrl: url } });
    console.log(`  ✓ ${name.padEnd(34)} (${(body.length / 1024).toFixed(0)}KB) → ${url}`);
    set++;
  }

  console.log(`\n${APPLY ? 'Set' : 'Would set'} images on ${set} items.  (${missingFile} src missing, ${missingItem} items not found)`);
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
