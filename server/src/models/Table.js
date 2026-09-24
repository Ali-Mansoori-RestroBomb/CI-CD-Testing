import mongoose from 'mongoose';
import readCacheInvalidation from './plugins/readCacheInvalidation.js';

const { Schema } = mongoose;

const TableSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableNumber: { type: Number },
    label: { type: String },
    qrToken: { type: String, unique: true },
    qrUrl: { type: String },
    qrImageUrl: { type: String },
    isActive: { type: Boolean, default: true },
    isAc: { type: Boolean, default: false },
    capacity: { type: Number, default: 4 },
    orderingEnabled: { type: Boolean, default: true },
    tableType: { type: String, enum: ['dine_in', 'room', 'counter'], default: 'dine_in' },
    floorOrWing: { type: String },
  },
  { timestamps: true }
);

TableSchema.pre('save', function (next) {
  if (this.tableType === 'counter' && (this.tableNumber == null || this.tableNumber === undefined)) {
    this.tableNumber = 0;
  }
  if (this.tableType === 'counter' && !this.label) {
    this.label = 'Counter Pickup';
  }
  next();
});

TableSchema.index({ restaurantId: 1 });

// Shared board reads (services/readCoalescer.js) are invalidated on every write.
TableSchema.plugin(readCacheInvalidation);

export default mongoose.model('Table', TableSchema);
