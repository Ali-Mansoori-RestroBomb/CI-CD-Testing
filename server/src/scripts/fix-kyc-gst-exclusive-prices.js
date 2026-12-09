/**
 * Kill Your Cravings — convert the remaining GST-INCLUSIVE prices to GST-EXCLUSIVE.
 *
 * WHY
 * `computeBill` (src/shared/billingMath.js) ADDS gstRatePercent on top of
 * unitPrice, and the codebase has no tax-inclusive mode. So MenuItem.price must
 * always be stored GST-exclusive. KYC runs at 5%.
 *
 * 23 of the store's 40 items already follow that (304.7 -> bills ₹320). The
 * conversion pass that produced them only touched `price` and never
 * `priceVariants[].price`, so it skipped every item carrying Dine-in/Takeaway
 * pricing — the whole Pav Bhaji and Rice sections. Those 14 items still hold the
 * printed menu price, so GST is applied a second time and the guest is
 * overcharged ~5% (Classic Red Pav Bhaji ₹230 bills ₹242).
 *
 * One item in the already-converted set is also off by a rupee:
 * Pyaaz Cheese Kulche is 257.8 and bills ₹271 where the card says ₹270.
 *
 * THE RULE
 * A price is wrong iff round(price * 1.05) is not a multiple of ₹5 — every
 * printed price on this card is a multiple of 5. That single test:
 *   • catches all 14 unconverted items and their variants,
 *   • catches Pyaaz Cheese Kulche,
 *   • leaves alone the three round prices that are already correct
 *     (Aloo Pyaaz Kulche 200 -> ₹210, Mix Veg Kulcha 200 -> ₹210,
 *      Butter Pav 19 -> ₹20),
 *   • and makes the script idempotent — after conversion every price passes,
 *     so a re-run is a no-op. That matters because some converted values land
 *     on integers (219, 238, 200) and a naive "is it fractional?" check would
 *     happily convert those a second time.
 *
 * Precision follows the existing 23: floor to one decimal (floor(x/1.05*10)/10).
 * Every write is round-trip asserted — the new value must bill back to exactly
 * the target printed price, or that item is REFUSED and left untouched.
 *
 *   node src/scripts/fix-kyc-gst-exclusive-prices.js            # DRY RUN
 *   node src/scripts/fix-kyc-gst-exclusive-prices.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { computeBill } from '../shared/billingMath.js';

const APPLY = process.argv.includes('--apply');
const GST = 5;

/** What a stored price actually bills, through the real billing math. */
const billOf = (price) =>
  computeBill({ items: [{ name: 'x', qty: 1, unitPrice: price }], gstRatePercent: GST }).grandTotal;

/** Every printed price on this card is a multiple of 5. */
const isPrintable = (n) => n % 5 === 0;

/** GST-exclusive value, matching the convention of the 23 already-converted items. */
const toExclusive = (printed) => Math.floor((printed / (1 + GST / 100)) * 10) / 10;

/**
 * The printed menu price a stored value is trying to represent.
 *  - stored is itself the printed price (integer multiple of 5) -> that is the target
 *  - stored is a botched conversion -> snap what it bills to the nearest ₹5
 */
function targetPrinted(stored) {
  if (Number.isInteger(stored) && isPrintable(stored)) return stored;
  return Math.round(billOf(stored) / 5) * 5;
}

/**
 * Does this single price bill to something the card could print?
 *
 * Careful: this test alone is NOT enough to decide a price is correct. A price
 * that is a multiple of 100 passes either way — inclusive 300 bills ₹315 and
 * exclusive 285.7 bills ₹300, and both are multiples of 5. That is why the
 * decision is made per ITEM below: a dish's base price and its variants are
 * always entered in one convention, so if any of them is provably inclusive,
 * they all are. Without this, Special Cheese Pav Bhaji's Takeaway 300 slips
 * through while its Dine-in 330 gets fixed, leaving one dish half-converted.
 */
const billsCleanly = (stored) => isPrintable(billOf(stored));

/** The corrected GST-exclusive value, or null when already right. */
function correction(stored) {
  const printed = targetPrinted(stored);
  const next = toExclusive(printed);
  if (billOf(next) !== printed) return { refuse: `${next} bills ₹${billOf(next)}, wanted ₹${printed}` };
  if (next === stored) return null;
  return { next, printed };
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findOne({ name: /kill your cravings/i }).select('name settings.gstRatePercent').lean();
  if (!r) throw new Error('Kill Your Cravings not found');
  const rate = Number(r.settings?.gstRatePercent);
  if (rate !== GST) throw new Error(`expected gstRatePercent ${GST}, found ${rate} — refusing`);
  console.log(`outlet: ${r.name.trim()} (${r._id})  gst=${rate}%\n`);

  const items = await MenuItem.find({ restaurantId: r._id }).sort({ category: 1, sortOrder: 1 }).lean();
  let changed = 0, refused = 0, ok = 0;

  for (const it of items) {
    // Decide per item: if ANY of its prices provably bills wrong, every price on
    // the dish is in the inclusive convention and all of them get converted.
    const allPrices = [it.price, ...(it.priceVariants || []).map((v) => v.price)];
    if (allPrices.every(billsCleanly)) { ok++; continue; }

    const base = correction(it.price);
    const variants = (it.priceVariants || []).map((v) => ({ v, c: correction(v.price) }));
    const touches = (base && !base.refuse ? 1 : 0) + variants.filter((x) => x.c && !x.c.refuse).length;
    const refusals = [base, ...variants.map((x) => x.c)].filter((c) => c?.refuse);

    if (refusals.length) {
      refused++;
      console.log(`  \x1b[31mREFUSED\x1b[0m ${it.name} — ${refusals.map((c) => c.refuse).join('; ')}`);
      continue;
    }
    if (!touches) { ok++; continue; }

    const parts = [];
    if (base) parts.push(`price ${it.price} → ${base.next}  (bills ₹${billOf(it.price)} → ₹${base.printed})`);
    for (const { v, c } of variants) if (c) parts.push(`${v.label} ${v.price} → ${c.next}  (bills ₹${billOf(v.price)} → ₹${c.printed})`);
    console.log(`  ${it.category} / ${it.name}`);
    for (const p of parts) console.log(`      ${p}`);

    if (APPLY) {
      const $set = {};
      if (base) $set.price = base.next;
      if (variants.some((x) => x.c)) {
        $set.priceVariants = it.priceVariants.map((v) => {
          const c = variants.find((x) => x.v.key === v.key)?.c;
          return c ? { ...v, price: c.next } : v;
        });
      }
      await MenuItem.updateOne({ _id: it._id }, { $set });
    }
    changed++;
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${changed} item(s) ${APPLY ? 'updated' : 'to update'} · ${ok} already correct · ${refused} refused · ${items.length} total`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
