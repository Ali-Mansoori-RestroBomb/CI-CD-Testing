import mongoose from 'mongoose';

/**
 * An owner-set goal Chotu tracks and nudges toward. Enforcement of
 * MAX_ACTIVE_GOALS lives in B7.3, not in the schema.
 */
export const GOAL_TYPES = ['revenue', 'weak_period', 'regulars', 'custom'];
export const GOAL_STATUSES = ['active', 'done', 'archived'];
export const MAX_ACTIVE_GOALS = 3;

const { ObjectId, Mixed } = mongoose.Schema.Types;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const chotuGoalSchema = new mongoose.Schema({
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  createdBy: { type: ObjectId, required: true },
  type: { type: String, enum: GOAL_TYPES, required: true },
  title: { type: String, required: true, trim: true, maxlength: 80 },
  target: { type: Number, min: 0, default: null },
  unit: { type: String, default: null },
  // Outlet-local YYYY-MM-DD.
  startDay: { type: String, required: true, match: DAY },
  endDay: { type: String, required: true, match: DAY },
  // Weak-period window, custom text.
  params: { type: Mixed, default: {} },
  progress: {
    value: { type: Number, default: 0 },
    pace: { type: Number, default: null },
    computedAt: { type: Date, default: null },
  },
  status: { type: String, enum: GOAL_STATUSES, default: 'active' },
}, { timestamps: true });

chotuGoalSchema.index({ restaurantId: 1, status: 1 });

export default mongoose.models.ChotuGoal || mongoose.model('ChotuGoal', chotuGoalSchema);
