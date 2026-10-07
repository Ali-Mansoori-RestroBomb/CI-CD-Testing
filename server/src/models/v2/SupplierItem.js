import mongoose from 'mongoose';
import { GST_RATES } from '../../data/hsnPurchaseRates.js';

const { Schema } = mongoose;

const MAX_ALIASES = 20;
const normAlias = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * What THIS supplier sells us and how they last billed it (spec 2026-10-05 §5.3).
 * The memory behind "fill MRP and GST in next time" (#8) and, from Phase 3, the
 * alias list bill lines are matched against. One row per (supplier, ingredient).
 * Prices are PRE-TAX; `lastPrice`/`mrp` per purchase unit, `lastPricePerStockUnit`
 * per the ingredient's stock unit.
 */
const SupplierItemSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    supplierItemName: { type: String, trim: true, maxlength: 200 },
    aliases: {
      type: [String],
      default: [],
      set: (arr) => [...new Set((arr || []).map(normAlias).filter(Boolean))].slice(0, MAX_ALIASES),
    },
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number, min: 0 },
    lastPrice: { type: Number, min: 0 },
    lastPricePerStockUnit: { type: Number, min: 0 },
    mrp: { type: Number, min: 0 },
    hsnCode: { type: String, trim: true, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
    gstRatePercent: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || GST_RATES.includes(v),
        message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40',
      },
    },
    lastBilledAt: { type: Date },
    lastInvoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice' },
    isPreferred: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

SupplierItemSchema.index({ restaurantId: 1, supplierId: 1, ingredientId: 1 }, { unique: true });
SupplierItemSchema.index({ restaurantId: 1, supplierId: 1 });
SupplierItemSchema.index({ restaurantId: 1, ingredientId: 1, lastBilledAt: -1 });
SupplierItemSchema.index({ restaurantId: 1, aliases: 1 });

export const normaliseAlias = normAlias;
export default mongoose.model('SupplierItem', SupplierItemSchema, 'supplieritems_v2');
