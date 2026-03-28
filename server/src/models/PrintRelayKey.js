import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Long-lived secret for on-site print relay (cloud PRINT_MODE=relay). Plain key shown once; only SHA-256 hash stored. */
const PrintRelayKeySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    keyHash: { type: String, required: true, unique: true },
    /** First segment of key for dashboard list (not enough to authenticate). */
    keyPrefix: { type: String, required: true },
    label: { type: String, default: '' },
    lastUsedAt: { type: Date },
  },
  { timestamps: true }
);

PrintRelayKeySchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('PrintRelayKey', PrintRelayKeySchema);
