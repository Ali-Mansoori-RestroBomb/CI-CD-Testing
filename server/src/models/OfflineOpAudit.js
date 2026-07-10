import mongoose from 'mongoose';

/**
 * Idempotency ledger for offline op replay. Every offline mutation carries a
 * client-generated `clientOpId`; replay dedupes against this so re-sends never
 * double-apply. Unique on (restaurantId, clientOpId).
 */
const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  clientOpId: { type: String, required: true },
  opType: { type: String, required: true }, // create_order | settle | cancel | void_item | ...
  status: { type: String, enum: ['applied', 'failed'], required: true },
  resultRefId: { type: mongoose.Schema.Types.ObjectId, default: null }, // created/affected order _id
  resultOrderNumber: { type: String, default: null },
  error: { type: String, default: '' },
  clientTs: { type: Date },
  appliedAt: { type: Date, default: Date.now },
});

schema.index({ restaurantId: 1, clientOpId: 1 }, { unique: true });

export default mongoose.models.OfflineOpAudit || mongoose.model('OfflineOpAudit', schema);
