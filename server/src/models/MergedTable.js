import mongoose from 'mongoose';

const { Schema } = mongoose;

const MergedTableSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableIds: [{ type: Schema.Types.ObjectId, ref: 'Table', required: true }],
    label: { type: String },
    combinedCapacity: { type: Number, required: true },
  },
  { timestamps: true }
);

MergedTableSchema.index({ restaurantId: 1 });

export default mongoose.model('MergedTable', MergedTableSchema);
