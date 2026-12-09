import mongoose from 'mongoose';
import { SERVICE_TYPES } from '../utils/serviceTypes.js';

const { Schema } = mongoose;

const ZonePriceEntrySchema = new Schema(
  {
    zone: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const PriceVariantSchema = new Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    price: { type: Number, required: true },
    aggregatorPrice: { type: Number, default: undefined },
    /** Zone-specific price overlay (e.g. AC vs non-AC). Overrides `price` for the given zone. */
    zonePrices: { type: [ZonePriceEntrySchema], default: undefined },
  },
  { _id: false }
);

const ModifierOptionSchema = new Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    priceAdjust: { type: Number, default: 0 },
    // Zone-priced add-on: explicit per-zone price (e.g. AC). Resolution follows
    // the ITEM's zonePricingMode — inherit applies the global markup to
    // priceAdjust, explicit uses these entries, none/absent stays flat.
    zonePrices: { type: [ZonePriceEntrySchema], default: undefined },
    preparationId: { type: Schema.Types.ObjectId, ref: 'Preparation' },
    // Direct stock draw for a single-ingredient add-on (Extra Cheese -> Cheese 30g).
    // Deducts independent of the dish recipe; coexists with preparationId (both apply).
    ingredientLink: {
      type: {
        ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
        quantity: { type: Number },
        unit: { type: String },
      },
      default: undefined,
    },
    /**
     * Sizes this option is offered in (#11). Empty/absent = every size, so
     * nothing already configured changes. Keys match `priceVariants[].key`.
     */
    variantKeys: { type: [String], default: undefined },
    /**
     * Size-specific stock draw: a Large cup empties a Large-Mango packet, not a
     * Small-Mango one. Takes precedence over `ingredientLink` — see
     * resolveOptionStockLink in utils/variantModifiers.js for the exact rule.
     */
    variantLinks: {
      type: [
        new Schema(
          {
            variantKey: { type: String, required: true },
            ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
            quantity: { type: Number },
            unit: { type: String },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
  },
  { _id: false }
);

const ModifierGroupSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    required: { type: Boolean, default: false },
    min: { type: Number, default: 0 },
    max: { type: Number, default: 1 },
    options: { type: [ModifierOptionSchema], default: [] },
  },
  { _id: false }
);

const MenuItemSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    category: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String },
    price: { type: Number, required: true },
    aggregatorPrice: { type: Number, default: undefined },
    priceVariants: { type: [PriceVariantSchema], default: undefined },
    // Owner-curated upsell links: other menu items pitched with this one
    // ("goes well with" in the Fast POS add-on sheet). Tapping one adds a
    // SEPARATE order line — unlike add-ons, they never multiply with this
    // item's quantity and report/deduct as their own product.
    upsellItemIds: { type: [Schema.Types.ObjectId], ref: 'MenuItem', default: undefined },
    modifierGroups: { type: [ModifierGroupSchema], default: undefined },
    variantType: {
      type: String,
      enum: ['portion', 'serving', 'piece', 'custom'],
      default: undefined,
    },
    /**
     * Item-level zone price overlay. Used when the whole item has a single price but different
     * zone rates (no size variants). For items with priceVariants, per-variant zonePrices take
     * precedence; this field acts as the fallback / flat-item override.
     */
    zonePrices: { type: [ZonePriceEntrySchema], default: undefined },
    /**
     * Controls how zone pricing is resolved for this item:
     *   'inherit' — use the restaurant-wide zonePricing markup (default, backward-compatible)
     *   'explicit' — use this item's own zonePrices / priceVariants[].zonePrices
     *   'none'    — zone pricing disabled for this item; serve base price regardless of zone
     */
    zonePricingMode: {
      type: String,
      enum: ['inherit', 'explicit', 'none'],
      default: 'inherit',
    },
    imageUrl: { type: String },
    isVeg: { type: Boolean, default: true },
    isJain: { type: Boolean, default: false },
    isVegan: { type: Boolean, default: false },
    spiceLevel: {
      type: String,
      enum: ['none', 'mild', 'medium', 'hot'],
      default: 'none',
    },
    prepTime: { type: Number, default: 10 },
    /**
     * Packaged goods sold at a fixed MRP (mineral water, branded drinks) are
     * often already tax-inclusive at the source and should not carry a
     * second GST charge on top. Snapshotted onto the order line at punch
     * time, same as category/courseOrder — a later edit here must not
     * retroactively change tax on a bill already printed or settled.
     */
    taxExempt: { type: Boolean, default: false },
    isAvailable: { type: Boolean, default: true },
    unavailableReason: { type: String, maxlength: 100 },
    availabilityMode: { type: String, enum: ['auto', 'manual'], default: 'auto' },
    manualUnavailableUntil: { type: Date, default: null },
    manualToggledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    manualToggledAt: { type: Date, default: null },
    isTodaysSpecial: { type: Boolean, default: false },
    /**
     * Dish that can only be sold packed (e.g. a sizzler printed on the takeaway card
     * alone). Selecting one in the POS switches the order to Takeaway and pins it there,
     * because a dine-in bill for it would price and route the whole order wrongly.
     */
    takeawayOnly: { type: Boolean, default: false },
    isChefSpecial: { type: Boolean, default: false },
    isLimitedTime: { type: Boolean, default: false },
    limitedUntil: { type: Date, default: undefined },
    availableInSlots: { type: [String], default: undefined },
    /**
     * Which channels this item may be sold in. ABSENT MEANS ALL THREE —
     * `default: undefined` so existing rows are untouched and read as
     * unrestricted. `takeawayOnly` above is derived from this on save.
     */
    serviceTypes: { type: [String], enum: SERVICE_TYPES, default: undefined },
    sortOrder: { type: Number, default: 0 },
    avgRating: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    ingredients: { type: String },
    /**
     * Keys from utils/dishInfo.js ALLERGEN_KEYS (normalised on every write), or
     * a value outside that list kept as written. Shown in the customer app only
     * with Restaurant.flags.allergensNutrition.
     */
    allergens: { type: [String], default: undefined },
    /** "May contain traces of nuts" — cross-contact the allergen list cannot say. */
    allergenNote: { type: String },
    /** Per serving; every field optional. Validated by utils/dishInfo.js normalizeNutrition. */
    nutrition: {
      type: new mongoose.Schema({
        servingSize: String,
        calories: Number,
        protein: Number,
        carbs: Number,
        fat: Number,
        sugar: Number,
        fibre: Number,
        sodium: Number,
      }, { _id: false }),
      default: undefined,
    },
    tasteProfile: { type: String },
    courseOrder: { type: Number, default: 3, min: 1, max: 5 },
    stationName: { type: String },
    stockTrackingEnabled: { type: Boolean, default: false },
    dailyStock: { type: Number, default: 0 },
    stockRemaining: { type: Number, default: 0 },
    isManualBestseller: { type: Boolean, default: false },
    isCombo: { type: Boolean, default: false },
    comboItems: {
      type: [{
        menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
        variantId: { type: String },
        quantity: { type: Number, default: 1 },
      }],
      default: undefined,
    },
    comboSavings: { type: Number },
    externalIds: {
      swiggyItemId: { type: String },
      zomatoItemId: { type: String },
    },
    /** Connect: POS-provided item ID used for dedup during ingest. */
    externalItemId: { type: String, index: true },
    /** Connect: origin of this row — 'native' (PWA/POS) or imported from a third-party POS. */
    dataOrigin: {
      kind: { type: String, enum: ['native', 'petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other', 'photo'], default: 'native', index: true },
      importId: { type: Schema.Types.ObjectId, ref: 'ConnectImport', index: true },
      importedAt: { type: Date },
    },
    /**
     * Direct stock-link for beverage / per-piece items that ARE an ingredient and need no recipe.
     * When set, each sale deducts `resolveLineQuantity(stockLink, variant)` converted to the
     * ingredient's base unit from `Ingredient.currentStock` via the stock mutator.
     * Back-compat: items with neither recipe nor stockLink deduct nothing (unchanged behaviour).
     */
    stockLink: {
      type: {
        ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
        /** Quantity consumed per sale in `unit` (default 1). Overridden by variantQuantities when variant matches. */
        quantityPerSale: { type: Number, default: 1 },
        /** Entry unit for quantityPerSale / variantQuantities (e.g. 'ml', 'g', 'piece'). */
        unit: { type: String },
        /** Per-variant quantity overrides (same shape as Recipe.ingredients[].variantQuantities). */
        variantQuantities: {
          type: [{ _id: false, variantKey: String, variantLabel: String, quantity: Number }],
          default: undefined,
        },
      },
      default: undefined,
    },
  },
  { timestamps: true }
);

MenuItemSchema.index({ restaurantId: 1, category: 1 });
MenuItemSchema.index(
  { restaurantId: 1, 'externalIds.swiggyItemId': 1 },
  { sparse: true }
);
MenuItemSchema.index(
  { restaurantId: 1, 'externalIds.zomatoItemId': 1 },
  { sparse: true }
);
MenuItemSchema.index(
  { restaurantId: 1, availabilityMode: 1, manualUnavailableUntil: 1 },
  { partialFilterExpression: { availabilityMode: 'manual' } }
);

export default mongoose.model('MenuItem', MenuItemSchema);
