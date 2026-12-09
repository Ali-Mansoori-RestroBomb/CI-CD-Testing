import mongoose from 'mongoose';

/**
 * Ledger of Chotu scheduler slot firings (B4.1). One row per
 * (store, slot, key): the runner claims a slot by inserting, and a duplicate-key
 * 11000 means "already claimed" — that unique index IS the once-per-slot
 * guarantee. On retry the runner updates status / claimedAt / attempts in place.
 * `expiresAt` (set per slot from SLOT_RUN_TTL_DAYS) drives the TTL sweep.
 */
const { ObjectId } = mongoose.Schema.Types;

export const SLOT_RUN_TTL_DAYS = { sweep: 7, default: 90 };

const chotuSlotRunSchema = new mongoose.Schema({
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  slot: { type: String, enum: ['morning', 'monday', 'night', 'sweep'], required: true },
  key: { type: String, required: true },
  status: { type: String, enum: ['claimed', 'done', 'failed'], default: 'claimed' },
  claimedAt: { type: Date, default: Date.now },
  finishedAt: { type: Date, default: null },
  attempts: { type: Number, default: 1 },
  error: { type: String, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: false });

chotuSlotRunSchema.index({ restaurantId: 1, slot: 1, key: 1 }, { unique: true });
chotuSlotRunSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.ChotuSlotRun || mongoose.model('ChotuSlotRun', chotuSlotRunSchema);
