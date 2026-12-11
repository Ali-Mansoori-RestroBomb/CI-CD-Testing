import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * The lease that serializes changes to the marketing site's `current` symlink
 * across processes: the PM2 site-build-runner (publish) and the API server
 * (rollback). One document, fixed `_id` — see `withReleaseLock` in
 * services/siteRelease.js for the acquire/release protocol.
 */
const ReleaseLockSchema = new Schema(
  {
    _id: { type: String },
    /** Random token of the current holder; null when free. */
    holder: { type: String, default: null },
    /** Holder's pid, for diagnostics only. Never used in any lock decision. */
    holderPid: { type: Number, default: null },
    acquiredAt: { type: Date, default: null },
    /** Past this instant the lease is treated as abandoned and can be taken. */
    expiresAt: { type: Date, default: null },
  },
  { versionKey: false }
);

export default mongoose.model('ReleaseLock', ReleaseLockSchema);
