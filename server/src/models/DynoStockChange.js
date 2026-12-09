import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoStockChangeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
    entityType: { type: String, enum: ['item', 'category'], required: true },
    entityId: { type: String, required: true },
    stockStatus: { type: Boolean, required: true },
    isProcessed: { type: Boolean, default: false, index: true },
    processedAt: { type: Date },
    statusResponse: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

DynoStockChangeSchema.index({ restaurantId: 1, isProcessed: 1, createdAt: 1 });

export default mongoose.model('DynoStockChange', DynoStockChangeSchema);
