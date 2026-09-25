import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import { costsAt, loadCostBook, priceWithMixFallback } from './ingredientCost.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const BUCKETS = ['opening', 'purchased', 'produced', 'sold', 'orderEdits', 'usedInMixes', 'wasted', 'adjusted'];
const USAGE = new Set(['sold', 'orderEdits', 'usedInMixes', 'wasted']);

/** Survey gotchas 1–6, as one table (D8). */
export function bucketOf(type, referenceType, negative) {
  if (referenceType === 'opening_balance') return 'opening';
  if (referenceType === 'reconcile') return 'orderEdits';
  if (type === 'purchase') return 'purchased';
  if (type === 'production') return negative ? 'usedInMixes' : 'produced';
  if (type === 'consumption') return referenceType === 'preparation' ? 'usedInMixes' : 'sold';
  if (type === 'waste') return 'wasted';
  if (type === 'adjustment' && referenceType === 'order_cancel') return 'sold';
  return 'adjusted';
}

export async function buildStockReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [groups, ingredients] = await Promise.all([
    StockLog.aggregate([
      { $match: { restaurantId: rid, createdAt: { $lt: end } } },
      { $group: {
        _id: {
          ingredientId: '$ingredientId',
          before: { $lt: ['$createdAt', start] },
          type: '$type',
          referenceType: '$referenceType',
          legacyReferenceType: '$legacyReferenceType',
          negative: { $lt: ['$quantity', 0] },
        },
        qty: { $sum: '$quantity' },
        valued: { $sum: { $cond: [{ $gt: ['$unitCost', null] }, { $multiply: ['$quantity', '$unitCost'] }, 0] } },
        unvaluedQty: { $sum: { $cond: [{ $gt: ['$unitCost', null] }, 0, '$quantity'] } },
        // Rows stamped exactly 0 — for a mix (I1) these are priced like unstamped rows.
        zeroStampedQty: { $sum: { $cond: [{ $eq: ['$unitCost', 0] }, '$quantity', 0] } },
      } },
    ]),
    Ingredient.find({ restaurantId: rid }).select('name unit kind location isActive').lean(),
  ]);

  const ids = ingredients.map((i) => String(i._id));
  const [rawStart, rawEnd, book] = await Promise.all([costsAt(rid, ids, start), costsAt(rid, ids, end), loadCostBook(rid)]);
  // I1: a mix unpriced at start/end reads its recipe raw cost instead of 0.
  const withMix = (m) => new Map(ids.map((id) => [id, priceWithMixFallback(book, id, m.get(id))]));
  const costStart = withMix(rawStart);
  const costEnd = withMix(rawEnd);
  const isMix = (id) => book.byId.get(id)?.kind === 'made';

  const acc = new Map(ids.map((id) => [id, Object.fromEntries(BUCKETS.map((b) => [b, { qty: 0, value: 0 }]))]));
  for (const g of groups) {
    const id = String(g._id.ingredientId);
    const a = acc.get(id);
    if (!a) continue;
    // A migrated row's own referenceType is always 'migration' (D8/migrateLedger
    // idempotency key); the legacy row's real referenceType — order, order_cancel,
    // etc — is what bucketOf needs to place it correctly. A migrated row backfilled
    // before legacyReferenceType existed has none, and stays bucketed as 'migration'
    // (unchanged behaviour) rather than guessed at.
    const effectiveReferenceType = g._id.referenceType === 'migration'
      ? (g._id.legacyReferenceType || 'migration')
      : g._id.referenceType;
    const bucket = g._id.before ? 'opening' : bucketOf(g._id.type, effectiveReferenceType, g._id.negative);
    a[bucket].qty += g.qty;
    // I1: a mix's zero-stamped rows contribute 0 to `valued`; price them at costEnd instead.
    const priceAtEnd = costEnd.get(id) || 0;
    const zeroQty = isMix(id) ? g.zeroStampedQty : 0;
    a[bucket].value += g.valued + (g.unvaluedQty + zeroQty) * priceAtEnd;
  }

  const rows = [];
  const totals = { opening: 0, purchased: 0, consumed: 0, usedInMixes: 0, wasted: 0, closing: 0 };
  for (const ing of ingredients) {
    const id = String(ing._id);
    const a = acc.get(id);
    const q = (b) => (USAGE.has(b) ? -a[b].qty : a[b].qty);
    const v = (b) => (USAGE.has(b) ? -a[b].value : a[b].value);
    const closing = BUCKETS.reduce((s, b) => s + a[b].qty, 0);
    const row = {
      ingredientId: id, name: ing.name, unit: ing.unit, kind: ing.kind, location: ing.location, isActive: ing.isActive !== false,
      opening: round3(q('opening')), purchased: round3(q('purchased')), produced: round3(q('produced')),
      sold: round3(q('sold')), orderEdits: round3(q('orderEdits')), consumed: round3(q('sold') + q('orderEdits')),
      usedInMixes: round3(q('usedInMixes')), wasted: round3(q('wasted')), adjusted: round3(q('adjusted')),
      closing: round3(closing),
      value: {
        opening: round2(q('opening') * (costStart.get(id) || 0)),
        purchased: round2(v('purchased')),
        consumed: round2(v('sold') + v('orderEdits')),
        usedInMixes: round2(v('usedInMixes')),
        wasted: round2(v('wasted')),
        closing: round2(closing * (costEnd.get(id) || 0)),
      },
      costMissing: (costEnd.get(id) || 0) === 0,
    };
    const moved = BUCKETS.some((b) => round3(a[b].qty) !== 0);
    if (!row.isActive && !moved) continue;
    rows.push(row);
    for (const k of Object.keys(totals)) totals[k] += row.value[k];
  }
  rows.sort((x, y) => x.name.localeCompare(y.name));
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  return { rows, totals: { value: totals } };
}
