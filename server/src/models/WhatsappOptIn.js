import mongoose from 'mongoose';

const whatsappOptInSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  phone: { type: String, required: true },
  status: { type: String, enum: ['in', 'out'], required: true },
  source: { type: String, default: '' },
}, { timestamps: true });

whatsappOptInSchema.index({ restaurantId: 1, phone: 1 }, { unique: true });

export default mongoose.models.WhatsappOptIn || mongoose.model('WhatsappOptIn', whatsappOptInSchema);
