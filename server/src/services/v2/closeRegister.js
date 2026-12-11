import mongoose from 'mongoose';
import DailyStock from '../../models/v2/DailyStock.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { applyStockChange } from './stockLedger.service.js';
import { requiresReason } from './variance.js';
import { buildRegisterBody } from './registerBody.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export const isCounted = (r) => r.counted !== null && r.counted !== undefined;

/**
 * Close one register — the ONE routine behind both a person pressing "Close
 * the day" (submitRegister) and the end-of-day sweep (closeMissedRegisters).
 * Spec: 2026-09-29-daily-register-autoclose-and-ux-design.md §4.2.
 *
 * Only COUNTED rows move stock. A row counted with a count-time snapshot
 * (`stockAtCount`) applies `counted − stockAtCount` as a delta — the LIVE
 * Ingredient.stock read at the moment of the count, which already reflects
 * every ledger row up to that instant. Using the SHOWN `expected`
 * (opening + purchasesAtCount − theoreticalAtCount) instead would double-count
 * any waste or stock-take logged between opening and the count: those rows
 * are deliberately excluded from purchases/theoretical (registerBody.js's
 * movementSince only sums purchase/production/consumption) so the variance
 * shown stays about recipe-vs-shelf, but they have already moved stock, so a
 * correction computed against `expected` would apply them a second time. A
 * row without a snapshot (pre-existing data from before this pin existed)
 * keeps the original `{ set: counted }`. Either way, sales AND waste/adjustments
 * logged AFTER the count survive the close untouched — only what happened
 * before the count is folded into the correction. Uncounted rows are
 * untouched and keep their lastCountedAt, so they stay due tomorrow. A
 * counted row's lastCountedAt is its own countedAt, never the close time.
 *
 * Claim → record the submission → apply → freeze, in that order, with the
 * release semantics submitRegister has always had: a throw from
 * applyStockChange hands the claim back (nothing moved); a throw after stock
 * moved does NOT (the submission already names the movement, for reopen).
 *
 * Returns { claimed: false } when another close won the claim.
 *
 * Callers must not pass a draft with no counted rows — the sweep marks those
 * missed; submitRegister refuses them.
 */
export async function closeRegister(doc, { dateParam, by = null, auto = false, now = new Date() }) {
  const restaurantId = doc.restaurantId;
  const submitId = new mongoose.Types.ObjectId();

  const claimed = await DailyStock.findOneAndUpdate(
    { _id: doc._id, restaurantId, status: 'draft' },
    {
      $set: { status: 'submitted' },
      $push: { submissions: { submitId, at: now, by: by || undefined, auto } },
    },
    { new: true },
  );
  if (!claimed) return { claimed: false };

  // What is applied and frozen is read from the CLAIMED document, never from
  // `doc`/`body`: a count saved after the caller read the register but before
  // this claim is on `claimed`, and nothing can change it after the claim
  // (PATCH is conditional on `status: 'draft'`). A manual close validated its
  // own pre-claim `body`; that body is not what gets applied (I3b, final review).
  let built;
  let countedRows;
  let applied;
  try {
    built = await buildRegisterBody(restaurantId, claimed, dateParam);
    countedRows = built.rows.filter(isCounted);
    const changes = countedRows.map((r) => (r.stockAtCount != null
      ? { ingredientId: r.ingredientId, delta: round3(r.counted - r.stockAtCount) }
      : { ingredientId: r.ingredientId, set: r.counted }));
    ({ applied } = await applyStockChange(restaurantId, changes, {
      type: 'adjustment',
      referenceType: 'daily_stock',
      referenceId: submitId,
      performedBy: by || undefined,
      note: auto ? `Daily register ${dateParam} (closed automatically)` : `Daily register ${dateParam}`,
    }));
  } catch (err) {
    await DailyStock.updateOne(
      { _id: claimed._id, status: 'submitted' },
      { $set: { status: 'draft' }, $pull: { submissions: { submitId } } },
    ).catch((releaseErr) => {
      console.error('[closeRegister] could not release the close claim:', releaseErr.message);
    });
    throw err;
  }

  let notExplained = 0;
  try {
    for (const row of built.rows) {
      const entry = claimed.entries.find((e) => String(e.ingredientId) === row.ingredientId);
      if (!entry) continue;
      entry.purchases = row.purchases;
      entry.theoretical = row.theoretical;
      entry.variance = row.variance;
      entry.variancePercent = row.variancePercent;
      entry.band = row.band;
      if (auto && isCounted(row) && requiresReason(row.band) && !row.varianceReason) {
        entry.varianceReason = 'not_explained';
        notExplained += 1;
      }
    }
    if (auto) {
      claimed.autoClosedAt = now;
      claimed.autoSummary = {
        applied: countedRows.length,
        uncounted: built.rows.length - countedRows.length,
        notExplained,
      };
    }
    await claimed.save();

    // Each counted ingredient is stamped with ITS OWN count time, not the
    // close time. The sweep closes yesterday's register at ~03:15 TODAY; a
    // `now` stamp would make countDue treat those daily items as counted
    // today, and they would vanish from today's register (C1, final review).
    // A row with no pinned countedAt (pre-snapshot data) falls back to `now`.
    if (countedRows.length) {
      const byTime = new Map();
      for (const r of countedRows) {
        const at = r.countedAt ? new Date(r.countedAt) : now;
        const key = at.getTime();
        if (!byTime.has(key)) byTime.set(key, { at, ids: [] });
        byTime.get(key).ids.push(r.ingredientId);
      }
      await Ingredient.bulkWrite([...byTime.values()].map(({ at, ids }) => ({
        updateMany: {
          filter: { _id: { $in: ids }, restaurantId },
          update: { $set: { lastCountedAt: at } },
        },
      })));
    }
  } catch (err) {
    console.error(
      '[closeRegister] stock moved and the close is recorded, but freezing the closed figures failed:',
      err.message,
    );
    throw err;
  }

  return {
    claimed: true,
    applied,
    submitId,
    body: built,
    counted: countedRows.length,
    uncounted: built.rows.length - countedRows.length,
    notExplained,
  };
}
