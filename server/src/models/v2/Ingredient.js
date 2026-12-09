import mongoose from 'mongoose';
import { GST_RATES } from '../../data/hsnPurchaseRates.js';

const { Schema } = mongoose;

/**
 * A dated record of every cost change (spec §6). Last-price-wins is kept — every
 * costing read expects `cost` to be current — but it stops being invisible, so
 * "why did our food cost jump" has an answer that is not a guess.
 */
const CostHistorySchema = new Schema(
  {
    cost: { type: Number, required: true },
    at: { type: Date, required: true },
    source: { type: String, enum: ['add_stock', 'purchase_order', 'edit', 'invoice'], required: true },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

/**
 * Ingredient (v2) — absorbs the legacy `Ingredient` AND `Preparation`.
 * A "mix" is simply kind: 'made'; its bill of materials lives in
 * recipes_v2 as a document with scope 'production'.
 *
 * `stock` is a cache of the ledger, never an independent source of truth:
 * Ingredient.stock === sum(StockLogV2.quantity) for this ingredient, always.
 * Only stockLedger.service.js may write it.
 */
const IngredientSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true },
    unit: { type: String, required: true, trim: true },

    kind: { type: String, enum: ['bought', 'made'], default: 'bought' },

    // buying
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number },              // recipe units in one purchase unit
    packLabel: { type: String, trim: true }, // "9.6 kg sack"
    cost: { type: Number, default: 0 },      // per stock unit
    costHistory: { type: [CostHistorySchema], default: [] },
    // GST on purchases (spec 2026-10-05 §5.2). A default the owner can change;
    // the rate printed on a supplier's bill always wins on that bill.
    hsnCode: { type: String, trim: true, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
    gstRatePercent: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || GST_RATES.includes(v),
        message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40',
      },
    },
    gstRateSource: { type: String, enum: ['hsn_default', 'owner', 'invoice', null], default: null },

    // control
    par: { type: Number, default: 0 },
    suggestedPar: { type: Number, default: null },
    suggestedParAt: { type: Date, default: null },
    suggestedParBasis: { type: String, default: null },

    // new in v2 (spec §4)
    yieldPercent: { type: Number, default: 100, min: 1, max: 100 },
    location: { type: String, default: 'unassigned', trim: true },
    countCadence: {
      type: String,
      enum: ['daily', 'weekly', 'monthly', 'never'],
      default: 'weekly',
    },
    /** Set by a register submit or by the All-stock "Count it" action. Drives cadence. */
    lastCountedAt: { type: Date, default: null },

    isPackaging: { type: Boolean, default: false },
    stock: { type: Number, default: 0 },

    category: { type: String, default: 'Other', trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'IngredientCategory', default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    expiryDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true },

    /** _id of the legacy ingredient or preparation this row came from. Migration idempotency. */
    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
    legacySource: { type: String, enum: ['ingredient', 'preparation', null], default: null },
  },
  { timestamps: true },
);

IngredientSchema.index({ restaurantId: 1, isActive: 1 });
IngredientSchema.index({ restaurantId: 1, location: 1, name: 1 });
// partialFilterExpression, not sparse: a compound sparse index only excludes a
// document when ALL of its fields are missing. restaurantId is always present,
// so a plain `sparse: true` here indexes every organically-created ingredient
// (legacyId absent) as { restaurantId, legacyId: null } and the second such
// ingredient in any restaurant fails to insert. The partial filter scopes the
// constraint to rows that actually carry a legacyId, which is the only case
// that needs uniqueness.
IngredientSchema.index(
  { restaurantId: 1, legacyId: 1 },
  { unique: true, partialFilterExpression: { legacyId: { $exists: true } } },
);

export default mongoose.model('IngredientV2', IngredientSchema, 'ingredients_v2');
