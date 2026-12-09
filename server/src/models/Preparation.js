import mongoose from 'mongoose';

const { Schema } = mongoose;

const PrepIngredientSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    quantity: { type: Number, required: true },
    unit: { type: String },
    variantQuantities: {
      type: [{ _id: false, variantKey: String, variantLabel: String, quantity: Number }],
      default: undefined,
    },
  },
  { _id: false }
);

const PreparationSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true },
    ingredients: { type: [PrepIngredientSchema], default: [] },
    yield: { type: Number, default: 1 },
    price: { type: Number, default: 0 },
    category: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    calculatedCost: { type: Number, default: 0 },
    lastCostCalculatedAt: { type: Date },
  },
  { timestamps: true }
);

PreparationSchema.index({ restaurantId: 1, name: 1 });
PreparationSchema.index({ restaurantId: 1, isActive: 1 });

export default mongoose.model('Preparation', PreparationSchema);
