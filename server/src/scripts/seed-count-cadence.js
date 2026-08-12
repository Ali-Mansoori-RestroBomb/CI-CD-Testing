import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import StockLog from '../models/v2/StockLog.js';

/**
 * Seed `countCadence` per ingredient — closes spec §11's own open item,
 * "Cadence seeding heuristic — value × turnover, thresholds to be set in
 * slice 4" (see task-8-brief.md). The thresholds are set here.
 *
 * The proxy for "worth counting often" is money MOVING through the
 * ingredient, not money sitting on the shelf: a ₹4000 sack of rice that
 * lasts a month matters less than ₹800 of paneer that turns over daily.
 *
 *     score = cost per unit × units consumed in the last 30 days
 *
 * Only `consumption` StockLogV2 rows count toward that — a `purchase` row is
 * money arriving and a `waste` row is money already lost; neither says how
 * often the shelf actually needs checking.
 *
 * Thresholds are percentiles, not absolute rupee cut-offs, because a cloud
 * kitchen and a 200-cover restaurant differ by an order of magnitude and any
 * fixed rupee figure would drop every ingredient into one band for one of
 * them.
 */
const WINDOW_DAYS = 30;
const DAILY_TOP = 0.20;   // top 20% by score -> daily
const WEEKLY_TOP = 0.50;  // next 30% (cumulative 50%) -> weekly; the rest -> monthly

/**
 * Score every active ingredient of one restaurant by 30-day consumption
 * value and rank it into a cadence band. Read-only.
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {{ now?: Date }} [opts]
 * @returns {Promise<Array<{ ingredientId: string, name: string, score: number, cadence: string }>>}
 */
export async function scoreIngredients(restaurantId, { now = new Date() } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const ingredients = await Ingredient.find({ restaurantId: rid, isActive: true })
    .select('name cost isPackaging countCadence')
    .lean();
  if (!ingredients.length) return [];

  const consumed = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: since } } },
    { $group: { _id: '$ingredientId', units: { $sum: '$quantity' } } },
  ]);
  // `quantity` is signed negative for consumption (StockLog.js) — the score wants magnitude.
  const consumedById = new Map(consumed.map((c) => [String(c._id), Math.abs(c.units)]));

  const scored = ingredients.map((ing) => ({
    ingredientId: String(ing._id),
    name: ing.name,
    isPackaging: !!ing.isPackaging,
    isNever: ing.countCadence === 'never',
    score: Math.round((Number(ing.cost) || 0) * (consumedById.get(String(ing._id)) || 0) * 100) / 100,
  }));

  // Partition BEFORE ranking. An ingredient that is packaging, scored
  // nothing in the window, or is already opted out with `never` can never
  // land on `daily` or `weekly` — including it in the pool would still
  // consume a percentile slot, pushing a genuine fast mover down a band.
  // (task-8 review, Finding B: a cloud kitchen with forty packaging SKUs and
  // twenty food items would otherwise spend most of its daily/weekly slots
  // on packaging that then gets overridden anyway, leaving almost nothing
  // genuinely counted daily.) Only genuine candidates compete for the bands.
  const setAside = [];
  const candidates = [];
  for (const row of scored) {
    if (row.isNever) {
      // Not a new assignment — carrying forward the operator's existing
      // opt-out so it is reported accurately, not silently overridden.
      setAside.push({ ...row, cadence: 'never' });
    } else if (row.isPackaging || row.score <= 0) {
      setAside.push({ ...row, cadence: 'monthly' });
    } else {
      candidates.push(row);
    }
  }

  // Rank descending by score; a stable name tie-break keeps output deterministic.
  candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const n = candidates.length;
  const dailyCutoff = Math.ceil(n * DAILY_TOP);
  const weeklyCutoff = Math.ceil(n * WEEKLY_TOP);

  const banded = candidates.map((row, index) => {
    let cadence;
    if (index < dailyCutoff) {
      cadence = 'daily';
    } else if (index < weeklyCutoff) {
      cadence = 'weekly';
    } else {
      cadence = 'monthly';
    }
    return { ...row, cadence };
  });

  return [...banded, ...setAside].map((row) => (
    { ingredientId: row.ingredientId, name: row.name, score: row.score, cadence: row.cadence }
  ));
}

/**
 * Plan (and, with `apply`, write) `countCadence` for one restaurant from
 * `scoreIngredients`'s heuristic.
 *
 * `never` is an operator's explicit opt-out, not a rank the heuristic can
 * land on — it is never assigned by this function, and an ingredient
 * already carrying it is left untouched even where its score would
 * otherwise rank it `daily`.
 *
 * Dry run by default, matching every other script in this repo that mutates
 * data (see the `--apply` gate in backfill-order-gst.js) — nothing is
 * written unless `apply` is true. This function writes only `countCadence`;
 * it never touches
 * `Ingredient.stock` (that field's only writer is stockLedger.service.js's
 * applyStockChange).
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {{ apply?: boolean, now?: Date }} [opts]
 * @returns {Promise<{ scanned: number, changed: number, byCadence: Record<string, number>, changes: Array<{ ingredientId: string, name: string, score: number, cadence: string }> }>}
 */
export async function seedCadence(restaurantId, { apply = false, now = new Date() } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await scoreIngredients(rid, { now });

  const current = await Ingredient.find({ restaurantId: rid, isActive: true })
    .select('countCadence')
    .lean();
  const currentById = new Map(current.map((c) => [String(c._id), c.countCadence]));

  const changes = rows.filter((r) => {
    const existing = currentById.get(r.ingredientId);
    return existing !== 'never' && existing !== r.cadence;
  });

  if (apply && changes.length) {
    await Ingredient.bulkWrite(
      changes.map((c) => ({
        updateOne: {
          filter: { _id: new mongoose.Types.ObjectId(c.ingredientId), restaurantId: rid },
          update: { $set: { countCadence: c.cadence } },
        },
      })),
      { ordered: false },
    );
  }

  const byCadence = rows.reduce((acc, r) => {
    acc[r.cadence] = (acc[r.cadence] || 0) + 1;
    return acc;
  }, {});

  return { scanned: rows.length, changed: changes.length, byCadence, changes };
}

/* ─── CLI ─────────────────────────────────────────────────────────────────
 * node src/scripts/seed-count-cadence.js <restaurantId> [--apply]
 * Dry run unless --apply is passed (see the `--apply` gate in
 * backfill-order-gst.js for the same convention elsewhere in this repo).
 */
if (import.meta.url === `file://${process.argv[1]}`) {
  const restaurantId = process.argv[2];
  const apply = process.argv.includes('--apply');
  if (!restaurantId) {
    console.error('Usage: node src/scripts/seed-count-cadence.js <restaurantId> [--apply]');
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }

  await mongoose.connect(uri);
  const result = await seedCadence(restaurantId, { apply });
  console.log(apply ? 'APPLIED' : 'DRY RUN — pass --apply to write');
  console.log(`scanned ${result.scanned}, ${apply ? 'changed' : 'would change'} ${result.changed}`);
  console.log(result.byCadence);
  for (const c of result.changes) console.log(`  ${c.name} -> ${c.cadence} (score ${c.score})`);
  await mongoose.disconnect();
  process.exit(0);
}
