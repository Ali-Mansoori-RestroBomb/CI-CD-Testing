/**
 * Attach LUSCIOUS product photos to menu items. Sources are the owner's own
 * shoot in ~/Downloads/{Bowls,Ice creams,Waffles}/<variant>/<uuid>.png .
 * Each PNG is downscaled with macOS `sips` (max 1200px, q80 jpeg) before R2.
 *
 * Mapped by (category, name) because several names repeat across categories
 * (Nutella Waffle, Triple Chocolate Waffle, Pista Kunafa, Biscoff).
 *
 *   node src/scripts/add-luscious-images.js            # DRY RUN
 *   node src/scripts/add-luscious-images.js --apply
 *   node src/scripts/add-luscious-images.js --apply --force   # overwrite existing imageUrl
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import MenuItem from '../models/MenuItem.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a6384c62f4de3deeb5355d6'; // Luscious
const DL = '/Users/dashdub/Downloads';
const TMP_DIR = '/private/tmp/luscious-img';

// [category, name, absolute source file]  — one confident photo per item.
const MAP = [
  // Cakes Bowl (Bowls/*)
  ['Cakes Bowl', 'Classic Chocolate Bowl', `${DL}/Bowls/Classic chocolate /271A26B4-0CF6-4CE9-B046-20CCA9B5E806.png`],
  ['Cakes Bowl', 'Triple Chocolate Bowl', `${DL}/Bowls/Triple chocolate /B211A5A0-9FF4-4B3C-82B6-B9C6ACD93BD9.png`],
  ['Cakes Bowl', 'Nutella Bowl', `${DL}/Bowls/Nutella bowl/48375677-139D-4B7B-9F35-85C9511E132C.png`],
  ['Cakes Bowl', 'Lotus Biscoff Bowl', `${DL}/Bowls/Biscoff/2EE967EE-29F3-4BB4-A338-FF6983C11189.png`],
  ['Cakes Bowl', 'Pista Kunafa Bowl', `${DL}/Bowls/Pista kunafa/DBD5C80C-C91B-4FE6-9F90-30A3920678C3.png`],

  // Popsicle Waffles (Waffles/Small/*)
  ['Popsicle Waffles', 'Sprinkle Waffle', `${DL}/Waffles/Small/Sprinkle waffle/0448E14E-52AA-4DC9-B81B-AA2B2692E952.png`],
  ['Popsicle Waffles', 'Kit-Kat Waffle', `${DL}/Waffles/Small/Kitkat waffle/09700539-58E8-441E-B3FA-1F2A7ED4BD93.png`],
  ['Popsicle Waffles', 'Kit-Kat + Nutella Waffle', `${DL}/Waffles/Small/Kit kat + nutella/1EFA1A50-1799-4680-BDF6-C9E9725FF328.png`],
  ['Popsicle Waffles', 'Nutella Waffle', `${DL}/Waffles/Small/Nutella waffle/1FC67F77-01A9-4BCA-A7ED-AFFB7E2B8E5A.png`],
  ['Popsicle Waffles', 'Brownie Waffle', `${DL}/Waffles/Small/Brownie waffle/B4344996-24DE-423B-9877-970E9D3A4462.png`],
  ['Popsicle Waffles', 'Brownie + Nutella Waffle', `${DL}/Waffles/Small/Brownie with nutella/062A20A7-1882-4C78-88DA-18DF76D693CE.png`],
  ['Popsicle Waffles', 'Paan Waffle', `${DL}/Waffles/Small/Pan waffle/031096F2-51B5-47E7-8BFF-10318E6DB2CB.png`],
  ['Popsicle Waffles', 'Pista Kunafa Waffle', `${DL}/Waffles/Small/Pista kunafa/169BCB82-8358-44D7-861A-89D6B67317F3.png`],
  ['Popsicle Waffles', 'Lotus Biscoff Waffle', `${DL}/Waffles/Small/Biscoff/C332A70F-35BA-494E-82A0-46E945050313.png`],
  ['Popsicle Waffles', 'Triple Chocolate Waffle', `${DL}/Waffles/Small/Triple chocolate /48247CC7-3092-40F4-AF98-26AF35E09D0C.png`],

  // Cheese Cream Waffles (Waffles/* larger cream waffles)
  ['Cheese Cream Waffles', 'Tiramisu Waffle', `${DL}/Waffles/Small/Tiramisu waffle/032180E2-4FA8-48A4-A8EE-3857B701AACA.png`],
  ['Cheese Cream Waffles', 'Biscoff Waffle', `${DL}/Waffles/Large/Biscoff/A2311121-1EE4-4F1D-BA97-21DA80F01A2D.png`],

  // Classic Waffles (Brussels) — Large triple chocolate
  ['Classic Waffles', 'Triple Chocolate Waffle', `${DL}/Waffles/Large/Triple chocolate /39C7C662-D0BD-40D7-9E66-E5A9A6F56C08.png`],
];

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function run() {
  if (!isR2Active() && !isDoActive()) { console.error('No object storage configured.'); process.exit(1); }
  if (!existsSync(TMP_DIR)) mkdirSync(TMP_DIR, { recursive: true });
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  console.log(`\n🖼  Luscious images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  let set = 0, missingFile = 0, missingItem = 0, skipped = 0;
  for (const [category, name, srcPath] of MAP) {
    if (!existsSync(srcPath)) { console.log(`  ⚠ FILE MISSING  ${category} / ${name}`); missingFile++; continue; }
    const item = await MenuItem.findOne({ restaurantId: rid, name, category }).lean();
    if (!item) { console.log(`  ⚠ ITEM MISSING  ${category} / "${name}"`); missingItem++; continue; }
    if (item.imageUrl && !FORCE) { console.log(`  SKIP  ${category} / ${name} (has image)`); skipped++; continue; }

    const key = `menu/luscious/${slug(category)}-${slug(name)}.jpg`;
    if (!APPLY) { console.log(`  WOULD  ${(category + ' / ' + name).padEnd(46)}`); set++; continue; }

    const out = `${TMP_DIR}/${slug(category)}-${slug(name)}.jpg`;
    execFileSync('/usr/bin/sips', ['-Z', '1200', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', srcPath, '--out', out], { stdio: 'ignore' });
    const body = readFileSync(out);
    const url = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    await MenuItem.updateOne({ _id: item._id }, { $set: { imageUrl: url } });
    console.log(`  ✓ ${(category + ' / ' + name).padEnd(46)} (${(body.length / 1024).toFixed(0)}KB)`);
    set++;
  }

  console.log(`\n${APPLY ? 'Set' : 'Would set'} images on ${set} items.  (${skipped} already had one, ${missingFile} src missing, ${missingItem} items not found)`);
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
