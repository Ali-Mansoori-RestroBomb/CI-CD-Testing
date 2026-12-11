import mongoose from 'mongoose';
import SupplierItem from '../../models/v2/SupplierItem.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { suggestHsn, gstDefaultsEnabled } from './gstDefaults.js';

/**
 * What to pre-fill on a bill or PO line (spec 2026-10-05 §5.3, item #8).
 * Order: this supplier's memory → any supplier's memory (most recently billed)
 * → the ingredient's own GST → the HSN table default (only when
 * gstDefaultsEnabled()) → nothing.
 */
const EMPTY = {
  supplierItemId: null, purchaseUnit: null, packSize: null, lastPrice: null,
  lastPricePerStockUnit: null, mrp: null, hsnCode: null, gstRatePercent: null,
};

function fromItem(si, source) {
  return {
    ...EMPTY,
    source,
    supplierItemId: String(si._id),
    purchaseUnit: si.purchaseUnit ?? null,
    packSize: si.packSize ?? null,
    lastPrice: si.lastPrice ?? null,
    lastPricePerStockUnit: si.lastPricePerStockUnit ?? null,
    mrp: si.mrp ?? null,
    hsnCode: si.hsnCode ?? null,
    gstRatePercent: si.gstRatePercent ?? null,
  };
}

export async function prefillLine({ restaurantId, supplierId, ingredientId }) {
  const valid = (id) => id && mongoose.isValidObjectId(id);
  if (!valid(ingredientId)) throw Object.assign(new Error('An ingredient is required'), { status: 400 });

  if (valid(supplierId)) {
    const own = await SupplierItem.findOne({ restaurantId, supplierId, ingredientId, isActive: true }).lean();
    if (own) return fromItem(own, 'supplier_item');
  }
  const any = await SupplierItem.findOne({ restaurantId, ingredientId, isActive: true })
    .sort({ lastBilledAt: -1, updatedAt: -1 }).lean();
  if (any) return fromItem(any, 'any_supplier_item');

  const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId })
    .select('name category hsnCode gstRatePercent purchaseUnit packSize').lean();
  if (!ing) throw Object.assign(new Error('Ingredient not found'), { status: 404 });
  if (ing.gstRatePercent !== null && ing.gstRatePercent !== undefined) {
    return { ...EMPTY, source: 'ingredient', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null, hsnCode: ing.hsnCode ?? null, gstRatePercent: ing.gstRatePercent };
  }
  const s = gstDefaultsEnabled() ? suggestHsn(ing.name, ing.category) : null;
  if (s) {
    return { ...EMPTY, source: 'hsn_default', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null, hsnCode: s.hsnCode, gstRatePercent: s.ratePercent };
  }
  return { ...EMPTY, source: 'none', purchaseUnit: ing.purchaseUnit ?? null, packSize: ing.packSize ?? null };
}
