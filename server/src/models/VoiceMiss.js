import mongoose from 'mongoose';

/**
 * Per-restaurant voice miss / correction log — the seed for the learning loop.
 * Written when the POS voice engine cannot resolve a spoken item (miss/ambiguous)
 * and again as 'corrected' once the human picks the right dish. Later phases read
 * this to promote per-restaurant aliases and to seed the LLM fallback.
 */
const voiceMissSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  surface: { type: String, required: true },              // 'floor' for POS
  transcript: { type: String, required: true },
  itemPhrase: { type: String, default: '' },
  outcome: { type: String, enum: ['miss', 'ambiguous', 'wrong', 'corrected'], required: true },
  candidates: [{ itemId: mongoose.Schema.Types.ObjectId, name: String, _id: false }],
  chosenItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
}, { timestamps: { createdAt: true, updatedAt: false } });

export default mongoose.models.VoiceMiss || mongoose.model('VoiceMiss', voiceMissSchema);
