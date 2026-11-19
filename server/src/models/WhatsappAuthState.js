import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  creds: { type: mongoose.Schema.Types.Mixed, default: {} },
  keys: { type: mongoose.Schema.Types.Mixed, default: {} },
  // Set once this instance's keys live in WhatsappAuthKey rows; `keys` is then a backup.
  keysMovedAt: { type: Date },
}, { minimize: false });

export default mongoose.models.WhatsappAuthState || mongoose.model('WhatsappAuthState', schema);
