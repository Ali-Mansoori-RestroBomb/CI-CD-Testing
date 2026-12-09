/**
 * Split-aware payment tender helpers.
 *
 * A settled order carries a single top-level `paymentMethod`, but a split-tender
 * bill (e.g. ₹100 cash + ₹147 UPI) stores its true breakdown on
 * `order.payment.split` (mirrors `TableSession.payment.split`). Historically the
 * top-level method for a split collapses to `'manual'`, and every money report
 * folds `manual → cash` — so the UPI portion of a split was silently counted as
 * cash, inflating the expected drawer. These helpers let both the order views and
 * every reconciliation surface distribute a split order's revenue across the
 * methods it was actually paid with.
 *
 * The split rows are used only for their PROPORTIONS: the caller supplies the
 * amount to distribute (the order's `total` in most reports), so the per-method
 * parts always sum back to the surface's own revenue figure — no drift versus
 * the non-split orders aggregated alongside them.
 */

import { allocateByWeight } from '../services/sessionBill.service.js';

export const TENDER_METHODS = ['cash', 'upi', 'card', 'online', 'manual'];

/** Positive, valid split rows for an order (empty array if none / single-tender). */
function validSplitRows(order) {
  const split = order?.payment?.split;
  if (!Array.isArray(split)) return [];
  return split.filter((r) => r && TENDER_METHODS.includes(r.method) && Number(r.amount) > 0);
}

/** True when this order was paid with two or more distinct tender lines. */
export function isSplitTender(order) {
  return validSplitRows(order).length > 1;
}

/**
 * Per-method tender lines for ONE order, for money reporting/display.
 * @param {object} order  Order doc/lean (reads `paymentMethod`, `payment.split`, `total`)
 * @param {object} [opts]
 * @param {number} [opts.amount]              amount to distribute (default `order.total`)
 * @param {boolean} [opts.foldManualToCash=true]  map a `'manual'` method to `'cash'`
 * @returns {Array<{method: string, amount: number}>}
 */
export function orderTenderBuckets(order, { amount, foldManualToCash = true } = {}) {
  const amt = Math.round((amount != null ? Number(amount) : Number(order?.total) || 0) * 100) / 100;
  const fold = (m) => (foldManualToCash && m === 'manual' ? 'cash' : m);
  const rows = validSplitRows(order);

  if (rows.length > 1) {
    // Distribute `amt` in the split's proportions (largest-remainder → sums to amt),
    // then merge rows that fold to the same method (e.g. two cash lines, or cash+manual).
    const parts = allocateByWeight(rows.map((r) => Number(r.amount)), amt);
    const merged = new Map();
    rows.forEach((r, i) => {
      const m = fold(r.method);
      merged.set(m, Math.round(((merged.get(m) || 0) + parts[i]) * 100) / 100);
    });
    return [...merged.entries()].map(([method, a]) => ({ method, amount: a }));
  }

  let method = order?.paymentMethod || rows[0]?.method || null;
  method = method ? fold(method) : 'unpaid';
  return [{ method, amount: amt }];
}

/**
 * Aggregation stages that turn each matched Order into one document PER tender
 * method, with `__tenders.method` + `__tenders.amount`, distributing split orders
 * by their `payment.split` proportions. Append after a `$match`, then `$group` /
 * `$match` on `$__tenders`.
 *
 * Split orders emit one row per method (their order count therefore contributes
 * once to each method they used); non-split orders emit exactly one row.
 *
 * @param {object} [opts]
 * @param {object} [opts.amountExpr]          Mongo expr for the amount to distribute (default `$total`)
 * @param {boolean} [opts.foldManualToCash=true]
 * @returns {object[]} pipeline stages
 */
export function tenderProjectStages({ amountExpr, foldManualToCash = true } = {}) {
  const amt = amountExpr || { $ifNull: ['$total', 0] };
  const foldMethod = (mExpr) =>
    foldManualToCash ? { $cond: [{ $eq: [mExpr, 'manual'] }, 'cash', mExpr] } : mExpr;

  return [
    {
      $addFields: {
        __amt: amt,
        __split: {
          $filter: {
            input: { $ifNull: ['$payment.split', []] },
            as: 'r',
            cond: { $gt: [{ $ifNull: ['$$r.amount', 0] }, 0] },
          },
        },
      },
    },
    {
      $addFields: {
        __tenders: {
          $cond: [
            { $gt: [{ $size: '$__split' }, 1] },
            {
              $let: {
                vars: { ssum: { $sum: '$__split.amount' } },
                in: {
                  $map: {
                    input: '$__split',
                    as: 'r',
                    in: {
                      method: foldMethod('$$r.method'),
                      amount: {
                        $cond: [
                          { $gt: ['$$ssum', 0] },
                          { $multiply: ['$__amt', { $divide: ['$$r.amount', '$$ssum'] }] },
                          0,
                        ],
                      },
                    },
                  },
                },
              },
            },
            [{ method: foldMethod({ $ifNull: ['$paymentMethod', 'unpaid'] }), amount: '$__amt' }],
          ],
        },
      },
    },
    { $unwind: '$__tenders' },
  ];
}
