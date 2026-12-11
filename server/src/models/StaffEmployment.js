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
    /**
     * Pay is OPTIONAL on the record, and owner-only to set.
     *
     * A manager can set someone up — designation, duty pattern, weekly off —
     * but cannot decide what they are paid, so the record has to be able to
     * exist before a wage does. Such a person is set up but NOT payable:
     * project C must treat a missing wage as "cannot pay, surface it", never
     * as zero, and the People page marks the gap rather than showing an empty
     * cell that reads as ₹0.
     */
    wageBasis: { type: String, enum: WAGE_BASES },
    wageAmount: { type: Number, min: 0 },
    /**
     * Where the payout sheet pays. OPTIONAL and owner-only to change, on the
     * same per-field guard the wage fields already use — an account number is
     * not a duty timing.
     *
     * Payouts end at a sheet: there is no bank connection and no automated
     * transfer, so nothing here is ever sent anywhere. The owner reads these
     * numbers off the CSV and pays however they already pay.
     */
    bankAccountNumber: { type: String, trim: true, default: '' },
    bankIfsc: { type: String, trim: true, uppercase: true, default: '' },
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
    /**
     * DPDP Act 2023. A selfie plus a location is personal data, so the person
     * consents before the camera ever opens, and we record which version of the
     * notice they agreed to — a reworded notice re-prompts.
     *
     * This lives here and NOT on Staff for the reason the whole module turns on:
     * staff.controller.js:list projects with a BLACKLIST (-passwordHash), so any
     * field added to Staff is returned to every manager. Nothing is ever added
     * to Staff. See staffListNoWages.test.js.
     */
    selfConsent: {
      acceptedAt: { type: Date, default: null },
      acceptedVersion: { type: String, default: null },
    },
    /** The staff PHONE app's own notice (APP_CONSENT_VERSION), kept apart from the kiosk's `selfConsent`. */
    appConsent: {
      acceptedAt: { type: Date, default: null },
      acceptedVersion: { type: String, default: null },
    },
    /**
     * The person's name, copied here at the moment their `Staff` login is
     * hard-deleted (staff.controller.js:remove). Their attendance rows and pay
     * lines outlive that document, and without a copy every HR screen could
     * only show an id or a generic label for them. Empty while the Staff doc
     * exists — the live name there is the source of truth. It lives here, not
     * on Staff, for the same reason as everything else in this collection.
     */
    formerName: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

StaffEmploymentSchema.index({ staffId: 1 }, { unique: true });

export default mongoose.model('StaffEmployment', StaffEmploymentSchema);
