import mongoose from 'mongoose';

/**
 * One rendered line of Chotu's speech (F5, #173). The in-memory cache in
 * tts.instance.js is per process and cold after every restart; this is what
 * makes a dish name rendered once stay rendered — across restarts, across the
 * cluster, and across stores (a "Paneer Tikka" sounds the same everywhere).
 *
 * `key` is a hash of the voice and the exact text, so a voice change is a miss,
 * never a wrong voice.
 */
const ttsClipSchema = new mongoose.Schema({
  key: { type: String, required: true },
  voice: { type: String, required: true },
  text: { type: String, required: true },
  audio: { type: Buffer, required: true },
  bytes: { type: Number, required: true },
  usedAt: { type: Date, default: Date.now },
}, { timestamps: { createdAt: true, updatedAt: false } });

ttsClipSchema.index({ key: 1 }, { unique: true });
// A dish taken off the menu stops being said; its clip ages out. Bumped at most
// once a day on use (ttsCache.js), so a live menu never expires.
ttsClipSchema.index({ usedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export default mongoose.models.TtsClip || mongoose.model('TtsClip', ttsClipSchema);
