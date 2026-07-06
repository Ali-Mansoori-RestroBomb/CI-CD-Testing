import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
  purpose: { type: String, enum: ['platform', 'restaurant'], required: true },
  phone: { type: String, default: '' },
  status: { type: String, enum: ['connecting', 'qr', 'connected', 'cooling', 'logged_out', 'banned'], default: 'connecting' },
  linkedAt: { type: Date, default: null },
  warmup: {
    dailyCount: { type: Number, default: 0 },
    dailyYmd: { type: String, default: '' },
    hourlyCount: { type: Number, default: 0 },
    hourStart: { type: Number, default: 0 },
  },
  healthScore: { type: Number, default: 100 },
  lastError: { type: String, default: '' },
  // Single-instance connection lease: the process currently holding the live socket.
  ownerToken: { type: String, default: null },
  ownerHeartbeatAt: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.models.WhatsappInstance || mongoose.model('WhatsappInstance', schema);
