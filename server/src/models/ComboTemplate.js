import mongoose from 'mongoose';

const { Schema } = mongoose;

const ComboStepSchema = new Schema(
  {
    label: { type: String, required: true },
    category: { type: String, required: true },
    maxPicks: { type: Number, default: 1 },
  },
  { _id: false }
);

const ComboTemplateSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    savings: { type: Number, default: 0 },
    steps: { type: [ComboStepSchema], required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

ComboTemplateSchema.index({ restaurantId: 1, isActive: 1 });

export default mongoose.model('ComboTemplate', ComboTemplateSchema);
