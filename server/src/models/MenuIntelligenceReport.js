import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true, index: true },
  generatedAt: { type: Date, default: Date.now },
  dataThrough: { type: Date, default: Date.now },
  mode: { type: String, default: 'day1' },
  orderCount: { type: Number, default: 0 },
  model: { type: String, default: '' },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });
export default mongoose.models.MenuIntelligenceReport || mongoose.model('MenuIntelligenceReport', schema);
