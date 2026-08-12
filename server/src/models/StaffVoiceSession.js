import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SESSION_STATUSES = ['free', 'busy', 'break', 'away'];

/**
 * One person, on their own phone, wearing an earpiece — the unit Chotu speaks
 * to. Everything before this addressed a browser SURFACE; this record is what
 * makes the unit a PERSON, which is the whole point of the spine.
 *
 * Presence is the socket; declared status lives here so it survives a reconnect
 * and is visible to the other workers in cluster mode.
 */
const StaffVoiceSessionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  deviceId: { type: String, required: true },
  status: { type: String, enum: SESSION_STATUSES, default: 'free' },
  stationName: { type: String, default: null },
  lastHeardAt: { type: Date, default: null },
  connectedAt: { type: Date, default: Date.now },
  disconnectedAt: { type: Date, default: null },
}, { timestamps: true });

// One session row per staff member per device.
StaffVoiceSessionSchema.index({ staffId: 1, deviceId: 1 }, { unique: true });

export default mongoose.models.StaffVoiceSession
  || mongoose.model('StaffVoiceSession', StaffVoiceSessionSchema);
