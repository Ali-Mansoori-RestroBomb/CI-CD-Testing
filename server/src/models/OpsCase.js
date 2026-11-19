import mongoose from 'mongoose';

const { Schema } = mongoose;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A rule firing for a person: the thing a manager/COO applies or waives.
 * Names are SNAPSHOTS so the case still reads after the rule or person is gone.
 */
const OpsCaseSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
  ruleId: { type: Schema.Types.ObjectId, ref: 'OpsRule', required: true },
  ruleName: { type: String, default: '' },
  effect: { type: String, enum: ['penalty', 'incentive'], required: true },

  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  staffName: { type: String, default: '' },
  staffRole: { type: String, default: '' },

  proposedAmount: { type: Number, required: true, min: 0 },
  /** What was actually applied; null until decided. */
  amount: { type: Number, default: null },
  evidence: [{
    _id: false,
    outcomeId: { type: Schema.Types.ObjectId, ref: 'OpsOutcome' },
    ymd: { type: String, match: YMD },
    label: { type: String, default: '' },
    outcome: { type: String, default: '' },
  }],
  windowEnd: { type: String, required: true, match: YMD },
  /** Identity of the firing: streak `ymd|itemKey`, window `start..end`. */
  firingKey: { type: String, required: true },

  status: { type: String, enum: ['pending', 'applied', 'waived', 'reversed'], default: 'pending' },
  /** Only the COO may decide (set by chain-level escalation). */
  cooOnly: { type: Boolean, default: false },
  decision: {
    by: {
      kind: { type: String, enum: ['staff', 'group', 'owner'] },
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
    },
    at: { type: Date, default: null },
    reason: { type: String, default: '' },
  },
  adjustmentId: { type: Schema.Types.ObjectId, default: null },
  /** Set when an applied case is reversed (its adjustment voided). */
  reversal: {
    by: {
      kind: { type: String, enum: ['staff', 'group', 'owner'] },
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
    },
    at: { type: Date, default: null },
    reason: { type: String, default: '' },
  },
}, { timestamps: true });

/** One case per rule per person per window: re-evaluating the same day is a no-op. */
OpsCaseSchema.index({ ruleId: 1, staffId: 1, firingKey: 1 }, { unique: true });
OpsCaseSchema.index({ restaurantId: 1, status: 1, windowEnd: -1 });

export default mongoose.models.OpsCase || mongoose.model('OpsCase', OpsCaseSchema);
