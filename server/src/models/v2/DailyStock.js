import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * The register's own reason vocabulary. Deliberately NOT the Log-waste list —
 * these are the words `server/src/models/DailyStock.js` already uses for a
 * variance, and staff know them. Verified against that file.
 */
const VARIANCE_REASONS = [
  'wastage', 'theft', 'spillage', 'measurement_error',
  'unrecorded_usage', 'received_unlogged', 'other',
  // Written only by the system, when a day auto-closes with an amber/red row
  // nobody explained (spec D3). Never accepted from a client.
  'not_explained',
];

/** What a person may pick. `not_explained` is the system's, never theirs. */
const CLIENT_VARIANCE_REASONS = VARIANCE_REASONS.filter((r) => r !== 'not_explained');

const EntrySchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    location: { type: String, default: 'unassigned', trim: true },
    unit: { type: String },

    /** Snapshotted when the register was opened, so a late delivery cannot rewrite history. */
    opening: { type: Number, default: 0 },
    purchases: { type: Number, default: 0 },
    theoretical: { type: Number, default: 0 },

    // null, not 0 — an uncounted row and a row counted as empty are different facts.
    counted: { type: Number, default: null },
    // The moment the count was saved, and the expected-stock inputs at that
    // moment. `purchasesAtCount`/`theoreticalAtCount` pin the variance SHOWN
    // (opening + purchasesAtCount − theoreticalAtCount): they exclude waste and
    // adjustment rows by design (registerBody.js's movementSince), so they are
    // deliberately NOT what drives the stock correction. `stockAtCount` — the
    // LIVE Ingredient.stock read at the same instant — is what drives that: it
    // already reflects every ledger row up to the count, waste and adjustments
    // included, so `counted − stockAtCount` never double-counts a waste entry
    // logged between opening and the count (closeRegister.js). All four null
    // together.
    countedAt: { type: Date, default: null },
    purchasesAtCount: { type: Number, default: null },
    theoreticalAtCount: { type: Number, default: null },
    stockAtCount: { type: Number, default: null },
    variance: { type: Number, default: null },
    variancePercent: { type: Number, default: null },
    band: { type: String, enum: ['green', 'amber', 'red', null], default: null },

    varianceReason: { type: String, enum: [...VARIANCE_REASONS, null], default: null },
    varianceNote: { type: String, maxlength: 200, default: null },
  },
  { _id: true },
);

/**
 * One submit generation. A register can be submitted, reopened and submitted
 * again; reopen must reverse exactly the rows THIS generation wrote, so each
 * submit mints its own id and the ledger rows carry it as `referenceId`.
 * Reversing by register id instead would double-reverse on the second reopen.
 */
const SubmissionSchema = new Schema(
  {
    submitId: { type: Schema.Types.ObjectId, required: true },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    reversedAt: { type: Date, default: null },
    reversedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    auto: { type: Boolean, default: false },
  },
  { _id: false },
);

const DailyStockSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    date: { type: Date, required: true },
    /**
     * `missed` is written only by services/v2/closeMissedRegisters.js, for a
     * draft nobody submitted before its grace window ran out. It carries NO
     * stock consequence — it records that the day went uncounted, and takes the
     * register out of `draft` so it can no longer be submitted days later
     * against a stale `opening` snapshot.
     */
    status: { type: String, enum: ['draft', 'submitted', 'missed'], default: 'draft' },
    missedAt: { type: Date, default: null },
    /** Set when the hourly sweep closed this register by applying what was counted. */
    autoClosedAt: { type: Date, default: null },
    autoSummary: {
      type: new Schema(
        { applied: Number, uncounted: Number, notExplained: Number },
        { _id: false },
      ),
      default: null,
    },
    entries: { type: [EntrySchema], default: [] },
    submissions: { type: [SubmissionSchema], default: [] },

    /**
     * The instant register.controller.js captured, BEFORE reading opening
     * stock, that movement is measured from — deliberately distinct from
     * Mongoose's own `createdAt`, which is only set once the document is
     * actually written. Using `createdAt` as that boundary let a change land
     * in the gap between the stock read and the write and fall into neither
     * `opening` (already snapshotted) nor `theoretical` (dated before the
     * boundary) — a phantom variance for stock that was correctly accounted
     * for (Finding 5, whole-slice review). Optional so an old document from
     * before this field existed falls back to `createdAt` (see
     * buildRegisterBody) rather than breaking.
     */
    openedAt: { type: Date },
  },
  { timestamps: true },
);

DailyStockSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export { VARIANCE_REASONS, CLIENT_VARIANCE_REASONS };
export default mongoose.model('DailyStockV2', DailyStockSchema, 'dailystocks_v2');
