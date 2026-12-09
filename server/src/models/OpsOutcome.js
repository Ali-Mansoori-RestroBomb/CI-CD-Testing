import mongoose from 'mongoose';

const { Schema } = mongoose;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One judged line of the ops ledger: "Ramesh, clean the grill, 20 Oct: missed".
 *
 * Written by the nightly day-close, never by a request. `staffId` is nullable
 * (an unowned line has no one to blame) and the unique index still includes it,
 * so a second unowned row for the same item/day collides like any other.
 * staffName / label are SNAPSHOTS - the row must read the same after the
 * person or the template is deleted.
 */
const OpsOutcomeSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  ymd: { type: String, required: true, match: YMD },
  itemKey: { type: String, required: true },
  source: { type: String, enum: ['checklist', 'task'], required: true },
  label: { type: String, default: '' },
  category: { type: String, default: '' },
  templateId: { type: Schema.Types.ObjectId, default: null },
  processId: { type: Schema.Types.ObjectId, default: null },

  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
  staffName: { type: String, default: '' },
  role: { type: String, default: null },

  outcome: { type: String, enum: ['done', 'late', 'missed', 'sent_back'], required: true },
  unowned: { type: Boolean, default: false },
  /** Nth time the same item was flagged that day; 0 for the first/only row. */
  flagNo: { type: Number, default: 0 },
  photoUrls: { type: [String], default: [] },
  doneAt: { type: Date, default: null },
}, { timestamps: true });

/** Idempotent day-close: re-judging a day upserts onto the same rows. */
OpsOutcomeSchema.index(
  { restaurantId: 1, ymd: 1, itemKey: 1, staffId: 1, flagNo: 1 },
  { unique: true },
);
/** Rule evaluation: one person's recent outcomes. */
OpsOutcomeSchema.index({ restaurantId: 1, staffId: 1, ymd: 1 });

export default mongoose.models.OpsOutcome || mongoose.model('OpsOutcome', OpsOutcomeSchema);
