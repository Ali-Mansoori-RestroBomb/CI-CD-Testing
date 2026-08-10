import mongoose from 'mongoose';

const { Schema } = mongoose;

const VariantQtySchema = new Schema(
  {
    key: { type: String },
    label: { type: String },
    qty: { type: Number },
  },
  { _id: false },
);

const LineSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    qty: { type: Number, required: true },
    unit: { type: String },
    variants: { type: [VariantQtySchema], default: undefined },
  },
  { _id: false },
);

/**
 * Recipe (v2) — the single expression of "this consumes that".
 *
 * Absorbs legacy Recipe, MenuItem.stockLink, Preparation-on-modifier,
 * modifier ingredientLink, PackagingRule and Ingredient.productionRecipe.
 *
 * `match` is stored as a string so one field can hold a menuItemId, an
 * option label, a categoryId, an orderType or an ingredientId. Callers
 * stringify ObjectIds before querying.
 *
 * The unique (restaurantId, scope, match) index is load-bearing: it is what
 * makes the legacy recipe-vs-stockLink precedence problem impossible, and
 * what stops one editor silently overwriting another's units.
 */
const RecipeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    scope: {
      type: String,
      enum: ['item', 'option', 'category', 'bill', 'order_type', 'production'],
      required: true,
    },
    match: { type: String, default: '', trim: true },
    lines: { type: [LineSchema], default: [] },
    /** Batch divisor. Production scope only; 1 elsewhere. */
    yield: { type: Number, default: 1, min: 0.01 },

    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
    legacySource: {
      type: String,
      enum: ['recipe', 'stock_link', 'preparation_link', 'ingredient_link', 'packaging_rule', 'production_recipe', null],
      default: null,
    },
  },
  { timestamps: true },
);

RecipeSchema.index({ restaurantId: 1, scope: 1, match: 1 }, { unique: true });
RecipeSchema.index({ restaurantId: 1, 'lines.ingredientId': 1 });

export default mongoose.model('RecipeV2', RecipeSchema, 'recipes_v2');
