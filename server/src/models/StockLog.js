import mongoose from 'mongoose';

const { Schema } = mongoose;

const StockLogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    type: {
      type: String,
      enum: ['purchase', 'consumption', 'waste', 'adjustment', 'production'],
      required: true,
    },
    quantity: { type: Number, required: true },
    unit: { type: String },
    referenceType: {
      type: String,
      enum: ['order', 'order_cancel', 'purchase_order', 'preparation', 'waste_log', 'stock_take', 'manual', 'daily_stock', 'expense', 'expense_void'],
    },
    referenceId: { type: Schema.Types.ObjectId },
    note: { type: String, maxlength: 500 },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Connect: POS-provided reference ID used for dedup during ingest. */
    externalRefId: { type: String, index: true },
    /** Connect: movement timestamp from source system (distinct from MongoDB createdAt). */
    timestamp: { type: Date },
    /** Connect: origin of this row — 'native' (PWA/POS) or imported from a third-party POS. */
    dataOrigin: {
      kind: { type: String, enum: ['native', 'petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other'], default: 'native', index: true },
      importId: { type: Schema.Types.ObjectId, ref: 'ConnectImport', index: true },
      importedAt: { type: Date },
    },
  },
  { timestamps: true }
);

StockLogSchema.index({ restaurantId: 1, createdAt: -1 });
StockLogSchema.index({ restaurantId: 1, ingredientId: 1, createdAt: -1 });

export default mongoose.model('StockLog', StockLogSchema);
