import mongoose from 'mongoose';

const { Schema } = mongoose;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A recorded recognition: "Ramesh was the best of July."
 *
 * SILENT by decision. The employee is not notified — this goes on their record
 * and the person who gave it decides how, and whether, to tell them. That is
 * why this model has no notification hook, no push, and no staff-facing route:
 * the silence is the feature, not an omission.
 *
 * Worth revisiting once a COO has used it for a month. A recognition nobody is
 * told about has a short half-life.
 */
const OpsAwardSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },

  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  /**
   * SNAPSHOTTED, not populated. A reference renders blank the day the person
   * is deleted, and a record that quietly loses its subject is worse than no
   * record — the same rule OpsRun entries and OpsTask history already follow.
   */
  staffName: { type: String, default: '' },

  /**
   * The range that was on screen when it was given, stored rather than
   * derived: "awarded for July" has to stay true when the report's date
   * inputs move.
   */
  periodFrom: { type: String, required: true, match: YMD },
  periodTo: { type: String, required: true, match: YMD },

  reason: { type: String, default: '', trim: true, maxlength: 500 },

  awardedBy: {
    kind: { type: String, enum: ['staff', 'group'], default: 'staff' },
    userId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },
  awardedAt: { type: Date, default: Date.now },

  /** Set when a chain executive gave it. The award still lives in the OUTLET. */
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
}, { timestamps: true });

OpsAwardSchema.pre('validate', function guardPeriod(next) {
  if (YMD.test(this.periodFrom || '') && YMD.test(this.periodTo || '') && this.periodFrom > this.periodTo) {
    return next(new Error('The award period runs backwards.'));
  }
  next();
});

/** The report's own query: this outlet, overlapping a range. */
OpsAwardSchema.index({ restaurantId: 1, periodFrom: 1, periodTo: 1 });

/**
 * ONE award per person per period.
 *
 * A double-click must not put two identical rows on someone's record. The
 * controller looks the existing row up and returns it rather than erroring, so
 * the second click is a no-op rather than a failure the user has to interpret.
 */
OpsAwardSchema.index(
  { restaurantId: 1, staffId: 1, periodFrom: 1, periodTo: 1 },
  { unique: true },
);

export default mongoose.models.OpsAward || mongoose.model('OpsAward', OpsAwardSchema);
