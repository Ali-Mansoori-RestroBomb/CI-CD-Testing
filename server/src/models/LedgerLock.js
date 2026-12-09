import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A short-lived, cross-process mutual exclusion lease over ONE person's pay
 * ledger. See `services/ledgerLock.service.js` for why it exists.
 *
 * It holds no money and no history. `StaffAdjustment` remains the only record
 * of what is owed, and every balance is still derived from the whole of it —
 * this collection exists purely so that a read-verify-write over that history
 * cannot interleave with another one. A row here is disposable: losing the
 * entire collection costs nothing but a moment of lost exclusion.
 */
const LedgerLockSchema = new Schema(
  {
    /** `${restaurantId}:${staffId}`. Per PERSON, not per restaurant — two
     *  owners settling two different people must not queue behind each other. */
    key: { type: String, required: true, unique: true },
    /** Random per acquisition. A release is scoped to it, so a body that
     *  overran its TTL cannot delete the lease its successor now holds. */
    holder: { type: String, required: true },
    acquiredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

/**
 * Housekeeping only. Acquisition already treats a lapsed lease as free (it
 * matches on `expiresAt: { $lte: now }`), so correctness never waits on the
 * TTL monitor, which runs only about once a minute. This index is what stops
 * the collection growing a row per person who was ever paid.
 */
LedgerLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('LedgerLock', LedgerLockSchema);
