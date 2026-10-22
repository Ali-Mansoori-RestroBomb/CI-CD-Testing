import mongoose from 'mongoose';

const { Schema } = mongoose;

const Actor = {
  kind: { type: String, enum: ['staff', 'group', 'owner'], default: 'staff' },
  userId: { type: Schema.Types.ObjectId, default: null },
  name: { type: String, default: '' },
};

/**
 * A penalty or incentive rule. Owned by exactly ONE of an outlet or a chain
 * group; a group rule applies to `restaurantIds` (empty = every branch).
 */
const OpsRuleSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  restaurantIds: { type: [Schema.Types.ObjectId], default: [] },

  name: { type: String, required: true, trim: true, maxlength: 120 },
  effect: { type: String, enum: ['penalty', 'incentive'], required: true },
  amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
  mode: { type: String, enum: ['auto', 'escalate'], default: 'escalate' },

  condition: {
    kind: {
      type: String,
      enum: ['missed_streak', 'late_streak', 'missed_count', 'done_streak', 'rate_below', 'rate_at_least'],
      required: true,
    },
    n: { type: Number, default: 0 },
    days: { type: Number, default: 0 },
    rate: { type: Number, default: 0 },
  },

  items: {
    kind: { type: String, enum: ['any', 'checklist_line', 'task_standard', 'category'], default: 'any' },
    processId: { type: Schema.Types.ObjectId, default: null },
    lineKey: { type: String, default: '' },
    templateId: { type: Schema.Types.ObjectId, default: null },
    category: { type: String, default: '' },
  },
  /** Empty = every role. */
  roles: { type: [String], default: [] },
  /** Outcomes dated before this never count (rule edits start a fresh slate). */
  activeFrom: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
  isActive: { type: Boolean, default: true },
  createdBy: Actor,
}, { timestamps: true });

/** Enforced here, not only in controllers: no write path may skip it. */
OpsRuleSchema.pre('validate', function exactlyOneOwner(next) {
  if (!this.groupId === !this.restaurantId) {
    return next(new Error('A rule belongs to exactly one of a group or a restaurant.'));
  }
  next();
});

OpsRuleSchema.index({ restaurantId: 1, isActive: 1 });
OpsRuleSchema.index({ groupId: 1, isActive: 1 });

export default mongoose.models.OpsRule || mongoose.model('OpsRule', OpsRuleSchema);
