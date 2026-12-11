import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One doc per restaurant, holding the last-issued ORD-#### numeric suffix.
 * Lets computeNextOrderNumber (Order.js) claim the next number with a single
 * atomic $inc instead of scanning every historical order to find the current
 * max — see PERF-001. Seeded once per restaurant from that same MAX-scan (so
 * numbering picks up exactly where the old scan-based scheme left off), then
 * every later order is O(1).
 */
const OrderNumberCounterSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { timestamps: false }
);

export default mongoose.model('OrderNumberCounter', OrderNumberCounterSchema);
