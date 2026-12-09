import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoOrderHistorySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    payload: { type: Schema.Types.Mixed },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.model('DynoOrderHistory', DynoOrderHistorySchema);
