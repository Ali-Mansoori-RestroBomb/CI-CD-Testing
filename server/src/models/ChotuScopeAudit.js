import mongoose from 'mongoose';

/**
 * One row per thing Chotu refused because it was outside the speaker's scope
 * (contract C9). The audit trail for "Chotu never tells anyone what the app
 * would not show them": who asked, what, and why it was refused. Never holds
 * the answer — there was none.
 */
const chotuScopeAuditSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  staffId: { type: String, default: null },
  role: { type: String, default: null },
  surface: { type: String, default: null },
  transcript: { type: String, default: '' },
  kind: { type: String, enum: ['ask', 'intent'], required: true },
  domain: { type: String, default: null },
  topic: { type: String, default: null },
  intent: { type: String, default: null },
  reason: { type: String, required: true },
  redirectTo: { type: String, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

// A trail, not a ledger: six months is enough to answer "who asked for sales".
chotuScopeAuditSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600 });

export default mongoose.models.ChotuScopeAudit || mongoose.model('ChotuScopeAudit', chotuScopeAuditSchema);
