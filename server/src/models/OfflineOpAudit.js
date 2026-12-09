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
  /**
   * True when the failure can never succeed on retry (see utils/offlineTerminal.js).
   * The client dead-letters these instead of retrying them for ever.
   */
  terminal: { type: Boolean, default: false },
  /**
   * The spot this op targeted. Recorded because without it a stuck bill_done
   * cannot be traced to the table it is freezing — which is exactly what made
   * the "dead spot" reports undiagnosable from the server side.
   */
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
  clientTs: { type: Date },
  appliedAt: { type: Date, default: Date.now },
  /**
   * Who actually performed this write — a hub-origin op's real staff member
   * (offline.controller.js's `actorFor`, stamped by the hub at write time, never
   * from a request body a client could spoof). String, not an ObjectId ref: the
   * owner's roster row uses the restaurant id as its own `id`
   * (hubSnapshot.controller.js), so this is not always a Staff document id.
   * Null for the direct staff replay route, whose own req.user (the session)
   * is already the audited actor and needs no separate row here.
   */
  staffId: { type: String, default: null },
  staffRole: { type: String, default: null },
});

schema.index({ restaurantId: 1, clientOpId: 1 }, { unique: true });

export default mongoose.models.OfflineOpAudit || mongoose.model('OfflineOpAudit', schema);
