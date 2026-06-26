import mongoose from 'mongoose';

const { Schema } = mongoose;

const PackagingItemSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    quantity: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const PackagingRuleSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true },
    scope: {
      type: String,
      enum: ['order_type', 'dish', 'bill'],
      required: true,
    },
    // order_type → 'dine_in'|'delivery'|'counter'; dish → menuItemId; bill → null
    match: { type: String, default: null },
    items: {
      type: [PackagingItemSchema],
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
        message: 'items must be a non-empty array',
      },
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

PackagingRuleSchema.index({ restaurantId: 1 });

export default mongoose.model('PackagingRule', PackagingRuleSchema);
