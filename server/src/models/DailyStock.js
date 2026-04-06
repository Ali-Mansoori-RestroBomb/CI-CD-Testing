import mongoose from 'mongoose';

const { Schema } = mongoose;

const DailyStockEntrySchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    openingStock: { type: Number, required: true },
    closingStock: { type: Number, default: null },
    systemExpected: { type: Number, default: null },
    variance: { type: Number, default: null },
    varianceReason: {
      type: String,
      enum: ['wastage', 'theft', 'spillage', 'measurement_error', 'unrecorded_usage', 'received_unlogged', 'other', null],
      default: null,
    },
    varianceNote: { type: String, maxlength: 200, default: null },
  },
  { _id: true }
);

const DailyStockSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    date: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'submitted'], default: 'draft' },
    submittedBy: { type: Schema.Types.ObjectId, default: null },
    submittedAt: { type: Date, default: null },
    entries: [DailyStockEntrySchema],
  },
  { timestamps: true }
);

DailyStockSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export default mongoose.model('DailyStock', DailyStockSchema);
