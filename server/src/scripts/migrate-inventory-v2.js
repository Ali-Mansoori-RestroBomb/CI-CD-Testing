import mongoose from 'mongoose';
import LegacyIngredient from '../models/Ingredient.js';
import LegacyPreparation from '../models/Preparation.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import StockLogV2 from '../models/v2/StockLog.js';
import { createIngredient, applyStockChange } from '../services/v2/stockLedger.service.js';

/**
 * Seed a count cadence from stock value: expensive stock is counted often,
 * dry goods rarely. Owners can change it afterwards; this is only a starting
 * point so nobody faces 200 blank cadence fields on day one.
 */
function seedCadence(ing) {
  if (ing.isPackaging) return 'monthly';
  const value = (Number(ing.currentStock) || 0) * (Number(ing.costPerUnit) || 0);
  if (value >= 5000) return 'daily';
  if (value >= 500) return 'weekly';
  return 'monthly';
}

/**
 * Copy legacy ingredients AND preparations into ingredients_v2.
 * Idempotent: rows already carrying a matching legacyId are skipped.
 *
 * Opening balances go through createIngredient, so every migrated row has a
 * ledger entry and the invariant holds before anything reads the collection.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ created: number, skipped: number, repaired: number }>}
 */
export async function migrateIngredients(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let created = 0;
  let skipped = 0;
  let repaired = 0;

  // A row counts as migrated only if it is COMPLETE. A crash between
  // createIngredient's document write and its ledger write leaves a row with a
  // legacyId and zero ledger rows — verifyLedgerInvariant reads 0 === 0 and
  // passes it, and a plain legacyId check would skip it forever, silently
  // losing that ingredient's opening balance.
  const existing = await IngredientV2.find({ restaurantId: rid })
    .select('_id legacyId')
    .lean();
  const existingByLegacy = new Map(
    existing.filter((e) => e.legacyId).map((e) => [String(e.legacyId), e]),
  );
  const withLedger = new Set(
    (await StockLogV2.distinct('ingredientId', { restaurantId: rid })).map(String),
  );

  const legacyIngredients = await LegacyIngredient.find({ restaurantId: rid }).lean();
  for (const ing of legacyIngredients) {
    const prior = existingByLegacy.get(String(ing._id));
    if (prior) {
      const opening = Number(ing.currentStock) || 0;
      if (opening !== 0 && !withLedger.has(String(prior._id))) {
        try {
          await applyStockChange(rid, [{ ingredientId: prior._id, delta: opening }], {
            type: 'purchase',
            referenceType: 'opening_balance',
            note: 'Opening balance (repaired after an interrupted migration)',
          });
          repaired++;
        } catch (err) {
          // 11000 = another process repaired this row between our read and our
          // write. The opening balance exists exactly once, which is the goal —
          // so this is a successful no-op, not a failure.
          if (err?.code !== 11000) throw err;
        }
      }
      skipped++;
      continue;
    }
    await createIngredient(rid, {
      name: ing.name,
      unit: ing.unit,
      kind: ing.kind === 'made' ? 'made' : 'bought',
      purchaseUnit: ing.purchase?.unit,
      packSize: ing.purchase?.stockPerUnit,
      packLabel: ing.purchase?.packLabel,
      cost: ing.costPerUnit || 0,
      par: ing.minimumStock || 0,
      suggestedPar: ing.suggestedMinimumStock ?? null,
      suggestedParAt: ing.suggestedMinimumStockAt ?? null,
      suggestedParBasis: ing.suggestedMinimumStockBasis ?? null,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: seedCadence(ing),
      isPackaging: ing.isPackaging === true,
      category: ing.category || 'Other',
      categoryId: ing.categoryId || null,
      supplierId: ing.supplierId,
      expiryDate: ing.expiryDate || null,
      isActive: ing.isActive !== false,
      stock: Number(ing.currentStock) || 0,
      legacyId: ing._id,
      legacySource: 'ingredient',
    });
    created++;
  }

  // Preparations become made ingredients. They hold no stock today, so they
  // start at zero and are stocked by their first production batch.
  const preparations = await LegacyPreparation.find({ restaurantId: rid }).lean();
  for (const prep of preparations) {
    // Preparations always migrate at stock: 0, so there is no opening balance
    // to lose — a plain skip is correct here, no repair branch needed.
    if (existingByLegacy.has(String(prep._id))) { skipped++; continue; }
    await createIngredient(rid, {
      name: prep.name,
      unit: 'piece',
      kind: 'made',
      cost: prep.calculatedCost || 0,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: 'weekly',
      category: prep.category || 'Other',
      isActive: prep.isActive !== false,
      stock: 0,
      legacyId: prep._id,
      legacySource: 'preparation',
    });
    created++;
  }

  return { created, skipped, repaired };
}
