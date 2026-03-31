import mongoose from 'mongoose';

const { Schema } = mongoose;

const IngredientSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    unit: { type: String, enum: ['kg', 'g', 'litre', 'ml', 'piece', 'dozen', 'bunch', 'pack'], required: true },
    currentStock: { type: Number, default: 0 },
    minimumStock: { type: Number, default: 0 },
    costPerUnit: { type: Number, default: 0 },
    expiryDate: { type: Date, default: null },
    category: {
      type: String,
      enum: ['Dairy', 'Produce', 'Dry Goods', 'Beverages', 'Meat', 'Spices', 'Oils', 'Bakery', 'Other'],
      default: 'Other',
    },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

IngredientSchema.index({ restaurantId: 1 });

export default mongoose.model('Ingredient', IngredientSchema);
