import mongoose from 'mongoose';

const { Schema } = mongoose;

const IngredientCategorySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    sortOrder: { type: Number, default: 0 },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

IngredientCategorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });
IngredientCategorySchema.index({ restaurantId: 1, sortOrder: 1 });

export default mongoose.model('IngredientCategory', IngredientCategorySchema);
