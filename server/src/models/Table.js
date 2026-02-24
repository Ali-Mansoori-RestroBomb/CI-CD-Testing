import mongoose from 'mongoose';

const { Schema } = mongoose;

const TableSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableNumber: { type: Number, required: true },
    label: { type: String },
    qrToken: { type: String, unique: true },
    qrUrl: { type: String },
    qrImageUrl: { type: String },
    isActive: { type: Boolean, default: true },
    isAc: { type: Boolean, default: false },
    capacity: { type: Number, default: 4 },
    orderingEnabled: { type: Boolean, default: true },
    tableType: { type: String, enum: ['dine_in', 'room'], default: 'dine_in' },
    floorOrWing: { type: String },
  },
  { timestamps: true }
);

TableSchema.index({ restaurantId: 1 });

export default mongoose.model('Table', TableSchema);
