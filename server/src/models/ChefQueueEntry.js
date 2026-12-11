import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Chotu K1 (#174): one order+station ticket on one chef's work queue.
 *
 * The rules live in services/kitchen/chefQueue.js; this only remembers them.
 * Two indexes carry the guarantees the rules rely on — read them before
 * changing either.
 */
const ChefQueueEntrySchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  chefId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
  stationName: { type: String, required: true },
  items: { type: [{ _id: false, name: String, qty: Number }], default: [] },
  /** K2 (#175): the menu items on the ticket, so prep times can be looked up. */
  itemIds: { type: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }], default: undefined },
  label: { type: String, default: null },
  state: {
    type: String,
    enum: ['waiting', 'in_progress', 'done', 'cancelled', 'skipped'],
    default: 'waiting',
  },
  /** Position in the chef's queue. Time-based with gaps, so K2 can insert between. */
  seq: { type: Number, required: true },
  enqueuedAt: { type: Date, required: true },
  startedAt: { type: Date, default: null },
pausedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
});

// A re-announced ticket must not queue twice.
ChefQueueEntrySchema.index({ restaurantId: 1, orderId: 1, stationName: 1 }, { unique: true });
// One thing in progress per chef — enforced here, so two closes racing cannot
// both move work up. Same trick as PairingSession's shortCode.
ChefQueueEntrySchema.index(
  { restaurantId: 1, chefId: 1 },
  { unique: true, partialFilterExpression: { state: 'in_progress' }, name: 'one_in_progress_per_chef' },
);
// The read path, and promote's "first waiting".
ChefQueueEntrySchema.index({ restaurantId: 1, chefId: 1, state: 1, seq: 1 });
// Closing by order (the ho-gaya path and order:updated know only the order).
ChefQueueEntrySchema.index({ orderId: 1, state: 1 });
// Operational, not history.
ChefQueueEntrySchema.index({ enqueuedAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });

export default mongoose.models.ChefQueueEntry || mongoose.model('ChefQueueEntry', ChefQueueEntrySchema);
