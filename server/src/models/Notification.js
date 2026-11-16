import mongoose from 'mongoose';

const NOTIF_TYPES = [
  'pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'order_ready', 'low_stock', 'expiring_stock',
  'cash_register_open', 'cash_register_close', 'marketing_lead', 'voucher_expiring',
  // Assigned tasks. This is a HARD enum: Notification.create with an unlisted
  // type throws, and createNotification rethrows everything except a duplicate
  // key — so a missing entry here 500s the request that assigned the task
  // rather than quietly skipping the bell.
  'ops_task_assigned', 'ops_task_submitted', 'ops_task_flagged',
  // An escalated Ops rule firing waiting for a manager / COO decision.
  'ops_case_pending',
  // The same, for a case about a manager: the owner is pinged, the manager is not.
  'ops_case_pending_owner',
  // An Ops item went overdue and no manager is on duty to chase it: owner only.
  'ops_overdue',
  // A staff-app leave/advance request nobody can decide: the outlet has no active manager. Owner only.
  'staff_request',
  // A recurring utility bill is coming due / is past due. Owner + manager.
  'bill_due', 'bill_overdue',
];

const NotificationSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },

  /**
   * The one person this notification is for, or null for the whole outlet.
   *
   * NULLABLE on purpose. Every notification that shipped before assigned tasks
   * keeps null and stays restaurant-wide, so there is no migration and no
   * behaviour change for orders, low stock or the register. A role-assigned
   * task also writes null and correctly reaches the whole role.
   *
   * Without this the bell is restaurant-wide: one person's job pings twelve
   * people, who then learn to ignore the bell — which degrades the EXISTING
   * alerts that share it, not just the new ones.
   */
  userId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },

  type: { type: String, enum: NOTIF_TYPES, required: true },
  /**
   * Roles allowed to see this row, or unset for everyone (every notification
   * written before this field). Set for a row that must NOT reach part of the
   * restaurant — e.g. a penalty about a manager, which that manager must not
   * see. Filtered on read (listNotifications / markRead / markAllRead), and
   * such a row is never broadcast to the restaurant room.
   */
  audienceRoles: { type: [String], default: undefined },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  severity: { type: String, enum: ['info', 'warning', 'high'], default: 'info' },
  refType: { type: String, enum: ['order', 'session', 'ingredient', 'table', 'ops_task', 'ops_case', 'bill', null], default: null },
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
