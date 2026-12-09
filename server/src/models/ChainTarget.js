import mongoose from 'mongoose';
import { FINANCE_METRIC_KEYS } from '../config/financeMetrics.js';

const { Schema } = mongoose;

/**
 * An executive's proposed change, held on the target it changes.
 *
 * One row per target rather than a row per proposal: there is never a question
 * of which of three pending rows is the real one, and a second proposal simply
 * replaces the first. The history lives in ChainAuditLog, which is what it is
 * for.
 */
const PendingSchema = new Schema(
  {
    value: { type: Number, required: true },
    proposedBy: { type: Schema.Types.ObjectId, default: null },
    proposedByName: { type: String, default: '' },
    proposedAt: { type: Date, default: Date.now },
    note: { type: String, default: '' },
  },
  { _id: false }
);

const ChainTargetSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    metric: { type: String, enum: FINANCE_METRIC_KEYS, required: true },

    // 'chain' is the DEFAULT for every branch, not a chain aggregate. A branch
    // opening tomorrow inherits it with no write at all, because resolution
    // falls through rather than copying.
    scope: { type: String, enum: ['chain', 'branch'], required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },

    // Money metrics store rupees PER DAY; ratio metrics store a percentage.
    // null means "proposed but never approved" — it annotates nothing.
    value: { type: Number, default: null },
    pending: { type: PendingSchema, default: null },

    updatedBy: { type: Schema.Types.ObjectId, default: null },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

// Mongo treats distinct nulls as equal in a unique index, which is exactly what
// we want: one chain-scope row per metric.
ChainTargetSchema.index({ groupId: 1, metric: 1, scope: 1, restaurantId: 1 }, { unique: true });

ChainTargetSchema.pre('validate', function normaliseScope(next) {
  if (this.scope === 'branch' && !this.restaurantId) {
    return next(new Error('A branch-scope target needs a restaurantId.'));
  }
  // Belt and braces against a chain row that carries a stray branch id: it
  // would occupy a second slot in the unique index and shadow the real default.
  if (this.scope === 'chain') this.restaurantId = null;
  next();
});

export default mongoose.model('ChainTarget', ChainTargetSchema);
