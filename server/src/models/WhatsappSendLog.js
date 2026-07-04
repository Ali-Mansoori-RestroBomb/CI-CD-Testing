import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  instanceKey: { type: String, required: true, index: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  to: { type: String, required: true },
  kind: { type: String, enum: ['text', 'document'], required: true },
  status: { type: String, enum: ['queued', 'sent', 'failed', 'blocked'], required: true },
  reason: { type: String, default: '' },
  ts: { type: Date, default: Date.now },
});

export default mongoose.models.WhatsappSendLog || mongoose.model('WhatsappSendLog', schema);
