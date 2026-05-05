import mongoose from 'mongoose';

const { Schema } = mongoose;

const PrintJobSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    /** 'receipt' for ESC/POS thermal, 'invoice' for PDF network, 'kot' for kitchen order ticket */
    type: { type: String, enum: ['receipt', 'invoice', 'kot'], default: 'receipt' },
    /** Routing key — agent uses this to pick the physical printer. 'bill' | 'kot' | <station> */
    printerKey: { type: String, default: 'bill' },
    /** Base64-encoded ESC/POS or PDF bytes */
    payload: { type: String, required: true },
    /** pending → printed | failed */
    status: { type: String, enum: ['pending', 'printed', 'failed'], default: 'pending', index: true },
    /** Human-readable label shown in relay logs */
    label: { type: String },
    printedAt: { type: Date },
    failReason: { type: String },
    /** Number of relay pickup attempts */
    attempts: { type: Number, default: 0 },
    /** Set when an agent acks. First-to-ack wins via conditional update on status='pending'. */
    agentAcked: {
      agentId: { type: String },
      status: { type: String, enum: ['printed', 'failed'] },
      ackedAt: { type: Date },
      errorMessage: { type: String },
    },
  },
  { timestamps: true }
);

/** Compound index for relay polling: pending jobs for a restaurant, oldest first */
PrintJobSchema.index({ restaurantId: 1, status: 1, createdAt: 1 });

/** Auto-expire printed/failed jobs after 24 hours */
PrintJobSchema.index({ printedAt: 1 }, { expireAfterSeconds: 86400, partialFilterExpression: { status: { $in: ['printed', 'failed'] } } });

/** Auto-expire pending jobs after 1 hour (no agent picked them up) */
PrintJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3600, partialFilterExpression: { status: 'pending' } });

export default mongoose.model('PrintJob', PrintJobSchema);
