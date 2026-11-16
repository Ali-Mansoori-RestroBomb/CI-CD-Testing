import mongoose from 'mongoose';
import { NOTE_LANGS } from './ChotuNote.js';

/**
 * Per-person Chotu preferences. `staffId` is `req.user.id` (owner =
 * restaurant `_id`), so owner and manager on one outlet get separate rows.
 */
export const PREF_VOLUMES = ['normal', 'less'];

const { ObjectId } = mongoose.Schema.Types;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const chotuPrefsSchema = new mongoose.Schema({
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  staffId: { type: ObjectId, required: true },
  // B5.2 "stop / band karo" -> false.
  whatsapp: { type: Boolean, default: true },
  // B5.2 "kam / less".
  volume: { type: String, enum: PREF_VOLUMES, default: 'normal' },
  lang: { type: String, enum: NOTE_LANGS, default: 'hinglish' },
  // null = rules default (B3.1).
  quietHours: {
    start: { type: String, default: null, match: HHMM },
    end: { type: String, default: null, match: HHMM },
  },
  mutedTopics: { type: [String], default: [] },
}, { timestamps: true });

chotuPrefsSchema.index({ restaurantId: 1, staffId: 1 }, { unique: true });

/** Find-or-create with defaults. */
chotuPrefsSchema.statics.forUser = function forUser(restaurantId, staffId) {
  const run = () => this.findOneAndUpdate(
    { restaurantId, staffId },
    { $setOnInsert: { restaurantId, staffId } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  // Concurrent first upserts can collide on the unique index; retry once.
  return run().catch((e) => { if (e && e.code === 11000) return run(); throw e; });
};

export default mongoose.models.ChotuPrefs || mongoose.model('ChotuPrefs', chotuPrefsSchema);
