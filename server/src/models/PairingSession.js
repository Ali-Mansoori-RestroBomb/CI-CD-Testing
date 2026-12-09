import mongoose from 'mongoose';

const { Schema } = mongoose;

const PairingSessionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    /**
     * What kind of device this code will pair. Defaults to print_agent so every
     * existing row and every already-shipped agent build keeps working.
     */
    deviceKind: { type: String, enum: ['print_agent', 'kds', 'hr_kiosk'], default: 'print_agent', index: true },
    /** 6-char Crockford-style code (no 0/O/1/I/L) shown in the dashboard */
    shortCode: { type: String, required: true },
    /** The long-lived agent token returned on successful /pair/claim.
     *  TODO(print-agent-v2): store hash only; plaintext is v1 parity with Restaurant.printAgents[].token. */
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

/** Unique among PENDING sessions only — claimed sessions don't block code recycling.
 *  (A claimed session sits in the collection until its expiresAt + TTL reaper run, which
 *  can be ~60s after expiry; without the partial filter, its shortCode would be unavailable
 *  for new pairings during that window.) */
PairingSessionSchema.index(
  { shortCode: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } }
);

export default mongoose.model('PairingSession', PairingSessionSchema);
