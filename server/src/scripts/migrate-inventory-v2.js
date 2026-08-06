import mongoose from 'mongoose';
import LegacyIngredient from '../models/Ingredient.js';
import LegacyPreparation from '../models/Preparation.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { createIngredient } from '../services/v2/stockLedger.service.js';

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
 * @returns {Promise<{ created: number, skipped: number }>}
 */
export async function migrateIngredients(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let created = 0;
  let skipped = 0;

  const existing = await IngredientV2.find({ restaurantId: rid })
    .select('legacyId')
    .lean();
  const done = new Set(existing.map((e) => String(e.legacyId)));

  const legacyIngredients = await LegacyIngredient.find({ restaurantId: rid }).lean();
  for (const ing of legacyIngredients) {
    if (done.has(String(ing._id))) { skipped++; continue; }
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
    if (done.has(String(prep._id))) { skipped++; continue; }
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

  return { created, skipped };
}
