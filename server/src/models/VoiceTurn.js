import mongoose from 'mongoose';

/**
 * One row per device-minted turn id (F3, #172 — C1's turn idempotency). A device
 * retrying a turn over a flaky link gets the stored response back instead of the
 * turn being applied again: a doubled "char naan" would be 8 naan, a doubled
 * "punch kar do" two orders.
 */
const voiceTurnSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  deviceId: { type: String, required: true },
  turnId: { type: String, required: true },
  status: { type: String, enum: ['pending', 'done'], default: 'pending' },
  response: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });

voiceTurnSchema.index({ restaurantId: 1, deviceId: 1, turnId: 1 }, { unique: true });
// A retry comes within seconds; a day covers a phone that reconnects much later.
voiceTurnSchema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 3600 });

export default mongoose.models.VoiceTurn || mongoose.model('VoiceTurn', voiceTurnSchema);
