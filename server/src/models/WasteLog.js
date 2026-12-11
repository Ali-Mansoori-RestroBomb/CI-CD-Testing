import mongoose from 'mongoose';

const { Schema } = mongoose;

const WasteLogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    ingredientName: { type: String },
    quantity: { type: Number, required: true },
    unit: { type: String },
    reason: {
      type: String,
      enum: ['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other'],
      default: 'other',
    },
    loggedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    loggedByName: { type: String },
    notes: { type: String },
  },
  { timestamps: true }
);

WasteLogSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('WasteLog', WasteLogSchema);
