import mongoose from 'mongoose';

const { Schema } = mongoose;

const IngredientSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true, trim: true },
    currentStock: { type: Number, default: 0 },
    minimumStock: { type: Number, default: 0 },
    suggestedMinimumStock: { type: Number, default: null },
    suggestedMinimumStockAt: { type: Date, default: null },
    suggestedMinimumStockBasis: { type: String, default: null },
    costPerUnit: { type: Number, default: 0 },
    expiryDate: { type: Date, default: null },
    category: { type: String, default: 'Other', trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'IngredientCategory', default: null },
    offerEligible: { type: Boolean, default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    isActive: { type: Boolean, default: true },

    // ── Items model extension (inventory engine) ──────────────────────────
    /** 'bought' = purchased raw material / packaging; 'made' = produced in-kitchen */
    kind: { type: String, enum: ['bought', 'made'], default: 'bought' },

    /** True for consumables that are packaging (cups, boxes) — excluded from food-cost */
    isPackaging: { type: Boolean, default: false },

    /**
     * Purchase pack info for bought ingredients.
     * unit       — purchase unit (e.g. 'box', 'case', 'bag')
     * stockPerUnit — how many recipe units are in one purchase unit (e.g. 9.6 kg per bag)
     * packLabel  — human-readable label shown on PO / receiving UI (e.g. '9.6kg sack')
     */
    purchase: {
      unit: { type: String, trim: true },
      stockPerUnit: { type: Number },
      packLabel: { type: String, trim: true },
    },

    /**
     * Production recipe for made ingredients.
     * components — BOM: which bought/made ingredients + quantities per batch
     * batchYield — how many units of this ingredient one production run produces
     */
    productionRecipe: {
      components: {
        type: [
          {
            _id: false,
            ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
            quantity: { type: Number },
          },
        ],
        default: undefined,
      },
      batchYield: { type: Number },
    },
  },
  { timestamps: true }
);

IngredientSchema.index({ restaurantId: 1 });

export default mongoose.model('Ingredient', IngredientSchema);
