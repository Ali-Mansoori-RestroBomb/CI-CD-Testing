import mongoose from 'mongoose';

/**
 * The one note type every Chotu surface reads (contract C6): WhatsApp, the
 * notebook, the dashboard strips. Surfaces differ in how they show a note,
 * never in what a note is.
 *
 * `staffId` is the recipient's `req.user.id` — for an owner that is the
 * restaurant `_id`, for staff the `Staff._id` — so it is an ObjectId and not
 * a ref. Dedupe is per recipient per outlet-local business day:
 * (restaurantId, staffId, businessDay, dedupeKey).
 */
export const NOTE_KINDS = ['morning', 'night', 'monday', 'alert'];
export const NOTE_STATUSES = ['unread', 'read', 'snoozed', 'done'];
export const NOTE_SEVERITIES = ['info', 'attention', 'urgent'];
export const NOTE_LANGS = ['hinglish', 'en', 'hi'];

const { ObjectId, Mixed } = mongoose.Schema.Types;

const chotuNoteSchema = new mongoose.Schema({
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  staffId: { type: ObjectId, required: true },
  role: { type: String, default: null },
  kind: { type: String, enum: NOTE_KINDS, required: true },
  // Scope topic; validated by B3.3 routing, not here.
  topic: { type: String, required: true, trim: true },
  // B9 source key, e.g. `review_radar`.
  source: { type: String, default: null },
  // attention/urgent feed ABHI DHYAAN DO.
  severity: { type: String, enum: NOTE_SEVERITIES, default: 'info' },
  title: { type: String, default: '' },
  body: { type: String, required: true },
  lang: { type: String, enum: NOTE_LANGS, default: 'hinglish' },
  // Numbers the composer may cite (B4.2 digit guard).
  facts: { type: Mixed, default: {} },
  // Strip target (B8.1).
  screen: { type: String, default: null },
  refType: { type: String, default: null },
  refId: { type: ObjectId, default: null },
  deepLink: { type: String, default: null },
  // Outlet-local YYYY-MM-DD.
  businessDay: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  dedupeKey: { type: String, required: true },
  status: { type: String, enum: NOTE_STATUSES, default: 'unread' },
  readAt: { type: Date, default: null },
  snoozedUntil: { type: Date, default: null },
  doneAt: { type: Date, default: null },
  // Per-channel delivery stamps (B4.3).
  delivered: {
    app: { type: Date, default: null },
    whatsapp: { type: Date, default: null },
  },
  // B3.2 escalation.
  escalatedAt: { type: Date, default: null },
  escalatedFromNoteId: { type: ObjectId, default: null },
}, { timestamps: { createdAt: true, updatedAt: true } });

chotuNoteSchema.index({ restaurantId: 1, createdAt: -1 });
chotuNoteSchema.index({ restaurantId: 1, staffId: 1, businessDay: 1, dedupeKey: 1 }, { unique: true });
chotuNoteSchema.index({ restaurantId: 1, staffId: 1, createdAt: -1 });
chotuNoteSchema.index({ restaurantId: 1, staffId: 1, status: 1, createdAt: -1 });

export default mongoose.models.ChotuNote || mongoose.model('ChotuNote', chotuNoteSchema);
