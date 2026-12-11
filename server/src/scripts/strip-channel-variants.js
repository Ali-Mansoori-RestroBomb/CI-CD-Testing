/**
 * One-off: drop dine-in/takeaway priceVariants from a store's menu items.
 *
 * Only touches items where BOTH channel prices are identical — carrying two
 * variants that say the same number buys nothing and makes the POS sheet ask a
 * pointless question. Items whose prices genuinely differ are reported and left
 * alone: removing those would silently charge takeaway the dine-in price.
 *
 * Dry run by default. Writes a rollback snapshot before applying.
 *
 *   node strip-channel-variants.js --restaurant <id> [--apply] [--include-different]
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';

const CHANNEL_KEYS = ['dinein', 'takeaway'];

function parseArgs(argv) {
  const out = { apply: false, restaurant: null, includeDifferent: false, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') out.apply = true;
    else if (argv[i] === '--include-different') out.includeDifferent = true;
    else if (argv[i] === '--restaurant') out.restaurant = argv[++i];
    else if (argv[i] === '--out') out.out = argv[++i];
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.restaurant) { console.error('--restaurant <id> required'); process.exit(1); }
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  await mongoose.connect(uri);

  const r = await Restaurant.findById(args.restaurant).select('name').lean();
  if (!r) { console.error('restaurant not found'); process.exit(1); }
  console.log(`[strip-channels] ${r.name}`);

  const items = await MenuItem.find({ restaurantId: args.restaurant }).lean();
  const planned = [];
  const different = [];

  for (const it of items) {
    const pv = Array.isArray(it.priceVariants) ? it.priceVariants : [];
    const chan = pv.filter((v) => CHANNEL_KEYS.includes(v?.key));
    if (chan.length < 2) continue;
    const others = pv.filter((v) => !CHANNEL_KEYS.includes(v?.key));
    if (others.length) { console.log(`  ? ${it.name}: has non-channel variants too — skipped`); continue; }

    const dinein = chan.find((v) => v.key === 'dinein');
    const takeaway = chan.find((v) => v.key === 'takeaway');
    const identical = Number(dinein?.price) === Number(takeaway?.price);

    if (!identical && !args.includeDifferent) {
      different.push({ name: it.name, dinein: dinein?.price, takeaway: takeaway?.price });
      continue;
    }
    // Keep the dine-in price as the single price — the higher of the two, and the
    // one an unqualified "price" has always meant on this menu.
    planned.push({
      _id: it._id,
      name: it.name,
      keepPrice: Number(dinein?.price ?? it.price),
      wasPrice: Number(it.price),
      variants: chan.map((v) => ({ key: v.key, price: v.price })),
    });
  }

  console.log(`[strip-channels] to strip: ${planned.length} | left alone (prices differ): ${different.length}`);
  for (const p of planned.slice(0, 8)) console.log(`   ${p.name} → single price ₹${p.keepPrice}`);
  if (planned.length > 8) console.log(`   … and ${planned.length - 8} more`);
  if (different.length) {
    console.log('[strip-channels] NOT touched — removing these would charge takeaway the dine-in price:');
    for (const d of different) console.log(`   ${d.name.padEnd(26)} dine-in ₹${d.dinein} / takeaway ₹${d.takeaway}`);
  }

  if (!args.apply) { console.log('[strip-channels] DRY RUN — nothing written.'); await mongoose.disconnect(); return; }
  if (!planned.length) { console.log('[strip-channels] nothing to write.'); await mongoose.disconnect(); return; }

  const snapshot = args.out || path.join(process.cwd(), `strip-channels-rollback-${args.restaurant}-${Date.now()}.json`);
  fs.writeFileSync(snapshot, JSON.stringify(planned, null, 2));
  console.log(`[strip-channels] rollback snapshot → ${snapshot}`);

  const res = await MenuItem.bulkWrite(
    planned.map((p) => ({
      updateOne: {
        filter: { _id: p._id },
        update: { $set: { price: p.keepPrice }, $unset: { priceVariants: '' } },
      },
    })),
    { ordered: false },
  );
  console.log(`[strip-channels] applied — ${res.modifiedCount} items updated.`);
  await mongoose.disconnect();
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
