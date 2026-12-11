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

/**
 * Whether a line applies at all — spec §2 of the rule-conditions design.
 *
 * Distinct from `variants`, which says how MUCH per size. This says WHETHER,
 * for one order type or one size. Both null means always, which is what every
 * line written before this field existed means, so nothing needs backfilling.
 *
 * There is no `takeaway`: Order.orderType is dine_in | delivery | counter, and
 * takeaway is counter. Verified against server/src/models/Order.js:99.
 */
const WhenSchema = new Schema(
  {
    orderType: { type: String, enum: ['dine_in', 'delivery', 'counter', null], default: null },
    variantKey: { type: String, default: null },
  },
  { _id: false },
);

const LineSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    qty: { type: Number, required: true },
    unit: { type: String },
    variants: { type: [VariantQtySchema], default: undefined },
    when: { type: WhenSchema, default: () => ({}) },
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
      enum: ['recipe', 'stock_link', 'preparation_link', 'ingredient_link', 'variant_link', 'packaging_rule', 'production_recipe', null],
      default: null,
    },
  },
  { timestamps: true },
);

/**
 * Refuse a condition that could never fire — or, worse, one that is silently
 * ignored rather than never firing.
 *
 * `bill` and `order_type` rules are collected once per ORDER with no variant in
 * context — see the "Once per ORDER" block in services/v2/orderScopes.js — so a
 * line inside one of them carrying `when.variantKey` can never match. Saving it
 * would leave the owner with a rule they believe is active and which silently
 * does nothing, which is worse than a rejection.
 *
 * `when.orderType` on an `order_type` rule is refused too: the rule's own
 * `match` already names the order type, so the field is either redundant or a
 * contradiction, and neither is worth storing.
 *
 * `production` rules are refused ANY condition, not just ones that could never
 * match. Production is never evaluated against an order at all — `resolveProduction`
 * in controllers/v2/stockActions.controller.js iterates `recipe.lines` directly,
 * with no `conditionHolds` check anywhere in that path — so a `when` on a
 * production line is not inert, it is ignored: the owner sets "delivery only" on
 * a mix's line and every batch consumes it regardless. That is a worse failure
 * than the bill/order_type cases above, where the line at least never fires; here
 * it always fires, contrary to what was configured.
 */
RecipeSchema.pre('validate', function validateLineConditions(next) {
  const scope = this.scope;
  for (const line of this.lines || []) {
    const when = line.when || {};
    if (scope === 'production' && (when.orderType || when.variantKey)) {
      return next(new Error(
        'A condition cannot be used on a production rule — production is never evaluated against an order, so the condition would be silently ignored rather than honoured.',
      ));
    }
    if (when.variantKey && (scope === 'bill' || scope === 'order_type')) {
      return next(new Error(
        `A variant condition cannot be used on a ${scope} rule — it is collected once per order, with no variant in context, so the line would never fire.`,
      ));
    }
    if (when.orderType && scope === 'order_type') {
      return next(new Error(
        'An order-type condition is redundant on an order_type rule — the rule already matches one order type.',
      ));
    }
  }
  return next();
});

RecipeSchema.index({ restaurantId: 1, scope: 1, match: 1 }, { unique: true });
RecipeSchema.index({ restaurantId: 1, 'lines.ingredientId': 1 });

export default mongoose.model('RecipeV2', RecipeSchema, 'recipes_v2');
