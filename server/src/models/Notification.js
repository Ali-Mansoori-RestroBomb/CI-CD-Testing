import mongoose from 'mongoose';

const NOTIF_TYPES = ['pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'order_ready', 'low_stock', 'expiring_stock', 'cash_register_open', 'cash_register_close', 'marketing_lead', 'voucher_expiring'];

const NotificationSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  type: { type: String, enum: NOTIF_TYPES, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  severity: { type: String, enum: ['info', 'warning', 'high'], default: 'info' },
  refType: { type: String, enum: ['order', 'session', 'ingredient', 'table', null], default: null },
  refId: { type: mongoose.Schema.Types.ObjectId, default: null },
  deepLink: { type: String, default: null },
  status: { type: String, enum: ['unread', 'read', 'resolved'], default: 'unread', index: true },
  readAt: { type: Date, default: null },
  resolvedAt: { type: Date, default: null },
  lastAlertedAt: { type: Date, default: null },
  meta: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });

NotificationSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
// 7-day retention
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });
// Race-safe dedupe: one open (non-resolved) notification per {restaurantId, type, refId}.
// Uses resolvedAt: { $type: 10 } (BSON null) because partialFilterExpression does not
// support $ne in MongoDB < 8.  resolvedAt is null on unread/read docs and a Date on
// resolved docs, so this cleanly excludes resolved docs from the unique constraint.
// Docs with null refId are also excluded (multiple null-refId notifications are allowed).
NotificationSchema.index(
  { restaurantId: 1, type: 1, refId: 1 },
  { unique: true, partialFilterExpression: { refId: { $type: 'objectId' }, resolvedAt: { $type: 10 } } }
);

export const NOTIFICATION_TYPES = NOTIF_TYPES;
export default mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);
