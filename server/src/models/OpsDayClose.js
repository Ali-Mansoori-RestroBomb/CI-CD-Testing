import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * "This outlet's day has been judged." The unique index is the idempotency
 * guard for the nightly close: a second run for the same day cannot re-judge.
 */
const OpsDayCloseSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  ymd: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  closedAt: { type: Date, default: Date.now },
  counts: {
    outcomes: { type: Number, default: 0 },
    cases: { type: Number, default: 0 },
  },
}, { timestamps: true });

OpsDayCloseSchema.index({ restaurantId: 1, ymd: 1 }, { unique: true });

export default mongoose.models.OpsDayClose || mongoose.model('OpsDayClose', OpsDayCloseSchema);
