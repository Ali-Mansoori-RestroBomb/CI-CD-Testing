import mongoose from 'mongoose';

const { Schema } = mongoose;

const RecipeIngredientSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    quantity: { type: Number, required: true },
    unit: { type: String },
  },
  { _id: false }
);

const RecipeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
    ingredients: { type: [RecipeIngredientSchema], default: [] },
    yield: { type: Number, default: 1, min: 0.01 },
    sauceBlendNote: { type: String, trim: true },
    calculatedCost: { type: Number, default: 0 },
    lastCostCalculatedAt: { type: Date },
  },
  { timestamps: true }
);

RecipeSchema.index({ restaurantId: 1, menuItemId: 1 }, { unique: true });

export default mongoose.model('Recipe', RecipeSchema);
