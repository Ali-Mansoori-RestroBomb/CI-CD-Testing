import mongoose from 'mongoose';

const { Schema } = mongoose;

const PairingSessionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    /** 6-char Crockford-style code (no 0/O/1/I/L) shown in the dashboard */
    shortCode: { type: String, required: true },
    /** The long-lived agent token returned on successful /pair/claim */
    agentToken: { type: String, required: true },
    /** pending → claimed; expired records are TTL-deleted */
    status: { type: String, enum: ['pending', 'claimed'], default: 'pending', index: true },
    deviceLabel: { type: String, maxlength: 80 },
    claimedByAgentId: { type: String },
    claimedByPlatform: { type: String, enum: ['windows', 'android'] },
    claimedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

/** TTL — auto-delete after expiresAt */
PairingSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Unique among active sessions (when not yet expired or claimed beyond TTL) */
PairingSessionSchema.index({ shortCode: 1 }, { unique: true });

export default mongoose.model('PairingSession', PairingSessionSchema);
