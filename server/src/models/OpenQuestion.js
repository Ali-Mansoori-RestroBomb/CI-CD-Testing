import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One question Chotu has put to one person and is still waiting on.
 *
 * Lives server-side so a dropped socket in a basement kitchen loses no state:
 * the phone reconnecting re-states the pending question rather than the thread
 * silently dying. The fields mirror the pure machine in
 * services/voice/dialog/dialogMachine.js — that file owns the policy, this one
 * only remembers it across a restart.
 */
const OpenQuestionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  askedOf: { type: Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
  about: {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    itemId: { type: Schema.Types.ObjectId },
    // One question per order+station (not per dish), naming what it is about so
    // the ask can say "Table 4, Americano aur 2 Cappuccino ready hai?".
    stationName: { type: String },
    itemIds: { type: [Schema.Types.ObjectId], default: undefined },
    items: { type: [{ _id: false, name: String, qty: Number }], default: undefined },
    label: { type: String },
  },
  expecting: { type: String, required: true },
  phase: {
    type: String,
    enum: ['pending', 'asked', 'answered', 'escalated', 'cancelled'],
    default: 'pending',
    index: true,
  },
  asksUsed: { type: Number, default: 0 },
  maxAsks: { type: Number, default: 4 },
  nextAskAt: { type: Date, required: true },
  escalateTo: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
  baseGapSec: { type: Number, default: 60 },
  /** Seconds after an ask during which a reply needs no wake word. */
  replyWindowSec: { type: Number, default: 90 },
  replyOpenUntil: { type: Date, default: null },
}, { timestamps: true });

// The runner's hot query: everything open and due.
OpenQuestionSchema.index({ phase: 1, nextAskAt: 1 });
// Questions are operational, not history — drop them after a day.
OpenQuestionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.models.OpenQuestion || mongoose.model('OpenQuestion', OpenQuestionSchema);
