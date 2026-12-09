/**
 * Attach BINGSU MAN's own card artwork to both outlets' menus.
 *
 * The source PDFs are one square card per page, and each page is a single
 * full-bleed 1248px JPEG with the dish name and price BAKED INTO the artwork —
 * not vector text laid over a clean photo. There is no clean photo to recover:
 * on the boba and tiramisu cards the lettering sits inside the splash graphics,
 * so a crop would either cut the drink or leave half a word. The whole card is
 * therefore used as the item image, which means the PRICE IS VISIBLE IN THE
 * PICTURE — reprice an item and its photo will contradict the menu until a new
 * card is supplied.
 *
 * The images are extracted straight from the PDFs here rather than from a
 * hand-prepared folder, so a re-run reproduces them exactly.
 *
 * ONE UPLOAD, BOTH OUTLETS. Jangid and Cinemax sell the identical catalogue
 * from identical artwork, so each card is uploaded once under
 * `menu/bingsuman/` and both outlets' items point at the same URL. (Benne Podi
 * needed a prefix per branch because its two outlets had DIFFERENT photos under
 * the same dish names; that does not apply here.) A later photo change from
 * the dashboard writes its own fresh key, so the outlets cannot overwrite each
 * other's.
 *
 *   node src/scripts/add-bingsuman-images.js            # DRY RUN
 *   node src/scripts/add-bingsuman-images.js --apply
 *   node src/scripts/add-bingsuman-images.js --apply --force   # replace existing
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const __dirname = dirname(fileURLToPath(import.meta.url));

const SLUGS = ['bingsuman-jangid', 'bingsuman-cinemax'];
const PDF_DIR = join(homedir(), 'Downloads');
const PDFS = { bingsu: 'bingsu .pdf', bobas: 'bobas .pdf', bowls: 'bowls.pdf', shakes: 'shakes.pdf', Tiramisu: 'Tiramisu .pdf' };
const WORK = '/private/tmp/bingsuman-img';

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function extractCards() {
  const raw = join(WORK, 'raw');
  mkdirSync(raw, { recursive: true });
  for (const [stem, file] of Object.entries(PDFS)) {
    const src = join(PDF_DIR, file);
    if (!existsSync(src)) throw new Error(`source PDF missing: ${src}`);
    execFileSync('/opt/homebrew/bin/pdfimages', ['-j', '-p', src, join(raw, stem)], { stdio: 'ignore' });
  }
  return raw;
}

async function run() {
  if (!isR2Active() && !isDoActive()) { console.error('No object storage configured.'); process.exit(1); }
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-bingsuman.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n🖼  Bingsu Man card images  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}\n`);

  const raw = extractCards();
  const present = new Set(readdirSync(raw));
  const missing = MENU.filter((m) => !present.has(m.card)).map((m) => `${m.name} → ${m.card}`);
  if (missing.length) throw new Error(`card file(s) not produced by pdfimages:\n  ${missing.join('\n  ')}`);
  console.log(`extracted ${present.size} cards from ${Object.keys(PDFS).length} PDFs — all ${MENU.length} menu rows matched\n`);

  const outlets = [];
  for (const s of SLUGS) {
    const r = await Restaurant.findOne({ slug: s }).select('name').lean();
    if (!r) throw new Error(`outlet slug=${s} not found`);
    outlets.push(r);
  }

  // 1. upload each distinct card once
  const urlFor = {};
  mkdirSync(join(WORK, 'small'), { recursive: true });
  for (const it of MENU) {
    const key = `menu/bingsuman/${slug(it.name)}.jpg`;
    if (!APPLY) { urlFor[it.name] = `(would upload) ${key}`; continue; }
    const out = join(WORK, 'small', `${slug(it.name)}.jpg`);
    execFileSync('/usr/bin/sips', ['-Z', '1200', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80',
      join(raw, it.card), '--out', out], { stdio: 'ignore' });
    const body = readFileSync(out);
    urlFor[it.name] = await putPublicObject({ key, body, contentType: 'image/jpeg' });
    process.stdout.write(`  uploaded ${slug(it.name).padEnd(28)} ${(body.length / 1024).toFixed(0)}KB\r`);
  }
  console.log(`${APPLY ? 'Uploaded' : 'Would upload'} ${MENU.length} cards under menu/bingsuman/`.padEnd(70));

  // 2. point both outlets' items at them
  let set = 0, skipped = 0, notFound = 0;
  for (const o of outlets) {
    console.log(`\n--- ${o.name} ---`);
    for (const it of MENU) {
      const item = await MenuItem.findOne({ restaurantId: o._id, name: it.name }).lean();
      if (!item) { console.log(`  ⚠ ITEM MISSING  "${it.name}"`); notFound++; continue; }
      if (item.imageUrl && !FORCE) { skipped++; continue; }
      if (!APPLY) { set++; continue; }
      await MenuItem.updateOne({ _id: item._id }, { $set: { imageUrl: urlFor[it.name] } });
      set++;
    }
    console.log(`  ${APPLY ? 'set' : 'would set'} images on ${MENU.length - skipped - notFound}/${MENU.length} items`);
  }

  console.log(`\n${APPLY ? 'Set' : 'Would set'} ${set} item images across ${outlets.length} outlets.`
    + `  (${skipped} already had one, ${notFound} item names not found)`);
  console.log('NOTE: the price is part of the artwork — repricing an item makes its photo wrong.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
