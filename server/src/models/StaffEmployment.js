import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Wage bases in real use across our stores. All four occur, often in one store:
 *  a chef on monthly, helpers on daily, extra hands per shift or by the hour. */
export const WAGE_BASES = ['monthly', 'daily', 'per_shift', 'hourly'];
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'casual'];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = {
  type: String,
  validate: { validator: (v) => v == null || HHMM.test(v), message: 'must be HH:mm' },
};

/**
 * The employee half of a person. `Staff` stays a pure auth record and is not
 * touched — deliberately, because `staff.controller.js:list` projects with a
 * BLACKLIST (`-passwordHash`) and is callable by any manager. A wage field on
 * `Staff` would be handed to every manager silently, with no change to that
 * endpoint to catch in review. Keeping compensation in its own collection makes
 * that leak structurally impossible rather than a projection someone must
 * remember.
 *
 * This is not a second people concept: `staffId` is still the identity, and
 * this hangs off it (see the note on `OpsProcess.js`).
 */
const StaffEmploymentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    designation: { type: String, trim: true, default: '' },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'full_time' },
    joinedOn: { type: Date, default: null },
    exitedOn: { type: Date, default: null },
    exitReason: { type: String, trim: true, default: '' },
    wageBasis: { type: String, enum: WAGE_BASES, required: true },
    wageAmount: { type: Number, required: true, min: 0 },
    dutyStart: { ...hhmm, required: true },
    dutyEnd: { ...hhmm, required: true },
    /** 0 = Sunday … 6 = Saturday. An array because some staff get two offs;
     *  empty means no fixed off, which is normal for casual staff. */
    weeklyOff: {
      type: [Number],
      default: () => [],
      validate: {
        validator: (v) => v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
        message: 'weeklyOff days must be integers 0-6',
      },
    },
  },
  { timestamps: true }
);

StaffEmploymentSchema.index({ staffId: 1 }, { unique: true });

export default mongoose.model('StaffEmployment', StaffEmploymentSchema);
