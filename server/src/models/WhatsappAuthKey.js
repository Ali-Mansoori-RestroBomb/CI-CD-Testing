import mongoose from 'mongoose';

/**
 * One Baileys signal key, one row. The keys used to live together on
 * WhatsappAuthState.keys, and every small key change rewrote that whole record, up
 * to 7.7 MB. Replicated into the oplog, that was nearly all the bytes written to
 * prod and most of the Atlas disk (2026-11-04).
 */
const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true },
  type: { type: String, required: true },
  id: { type: String, required: true },
  value: { type: mongoose.Schema.Types.Mixed },
}, { minimize: false });

schema.index({ instanceKey: 1, type: 1, id: 1 }, { unique: true });

export default mongoose.models.WhatsappAuthKey || mongoose.model('WhatsappAuthKey', schema);
