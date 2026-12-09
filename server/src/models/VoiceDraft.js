import mongoose from 'mongoose';

/**
 * A captain's order while it is being spoken (F3, #172): the notepad between
 * "table 4 chalu kar do" and "punch kar do". Nothing here reaches the kitchen —
 * punch turns it into a real Order through the manual-order path.
 *
 * It lives on the server, not in the WebView, because the WebView stops
 * listening the moment the phone locks, and "from the pocket" is the premise.
 * Keyed by device: at most one ACTIVE draft per (restaurant, device), enforced
 * by the partial unique index below.
 *
 * Spec: docs/superpowers/specs/2026-10-15-chotu-f3-server-draft.md
 */
const draftLineSchema = new mongoose.Schema({
  lineId: { type: String, required: true },
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  name: { type: String, required: true },
  qty: { type: Number, required: true, min: 1, max: 99 },
  note: { type: String, default: undefined },
  variantKey: { type: String, default: undefined },
  variantLabel: { type: String, default: undefined },
}, { _id: false });

const voiceDraftSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  deviceId: { type: String, required: true },
  staffId: { type: String, default: null },
  tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
  tableNumber: { type: Number, required: true },
  isAc: { type: Boolean, default: false },
  status: { type: String, enum: ['open', 'punching', 'punched', 'abandoned'], default: 'open' },
  // True while open or punching. A separate field because the one-per-device
  // index needs an equality filter, not an $in over statuses.
  active: { type: Boolean, default: true },
  lines: { type: [draftLineSchema], default: [] },
  // Bumped on every line write; a write against a stale rev is refused, so two
  // turns racing on one draft cannot overwrite each other's dish.
  rev: { type: Number, default: 0 },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  orderNumber: { type: String, default: null },
  punchedAt: { type: Date, default: null },
  punchError: { type: String, default: null },
  // Chotu asked "poora order cancel karun?" at this moment; a yes soon after is the answer.
  cancelAskedAt: { type: Date, default: null },
  // A draft nobody touched for half a day is a table that left; let it go.
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

voiceDraftSchema.index(
  { restaurantId: 1, deviceId: 1 },
  { unique: true, partialFilterExpression: { active: true }, name: 'one_active_draft_per_device' },
);
voiceDraftSchema.index({ restaurantId: 1, deviceId: 1, punchedAt: -1 });
voiceDraftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.VoiceDraft || mongoose.model('VoiceDraft', voiceDraftSchema);
