import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, unique: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
  purpose: { type: String, enum: ['platform', 'restaurant'], required: true },
  phone: { type: String, default: '' },
  status: { type: String, enum: ['connecting', 'qr', 'connected', 'cooling', 'logged_out', 'banned'], default: 'connecting' },
  // Latest unscanned QR string (or null). Persisted, not just held in the linking
  // worker's memory: the app runs PM2 cluster mode, so a browser's polling
  // GET /whatsapp/qr requests are load-balanced across every worker — one that
  // never handled the link request has no in-memory copy of it at all. See
  // sessionManagerQrCluster.test.js.
  qr: { type: String, default: null },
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
