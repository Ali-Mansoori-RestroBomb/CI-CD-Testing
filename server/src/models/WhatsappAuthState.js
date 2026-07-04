import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  creds: { type: mongoose.Schema.Types.Mixed, default: {} },
  keys: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { minimize: false });

export default mongoose.models.WhatsappAuthState || mongoose.model('WhatsappAuthState', schema);
