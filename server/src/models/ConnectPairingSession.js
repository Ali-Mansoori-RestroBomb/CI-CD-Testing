import mongoose from 'mongoose';

const Schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  shortCode: { type: String, required: true },
  status: { type: String, enum: ['pending', 'claimed', 'expired'], default: 'pending', index: true },
  qrPayload: String,
  expiresAt: { type: Date, required: true, index: true },
  claimedByAgentId: String,
  claimedAt: Date,
}, { timestamps: true });

Schema.index({ shortCode: 1 }, { partialFilterExpression: { status: 'pending' }, unique: true });

export default mongoose.model('ConnectPairingSession', Schema);
