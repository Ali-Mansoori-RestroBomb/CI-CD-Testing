import Notification from '../models/Notification.js';
import { sendPushToStaffByRole } from './push.service.js';

const STAFF_SOURCES = ['manual', 'counter', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'];

/**
 * Roles to notify via web push for each notification type.
 * Preserves existing audiences:
 *   pwa_order / order_punched  → all staff (mirrors sendPushForNewOrder which had no role filter)
 *   bill_asked / waiter_call   → floor staff + manager (mirrors the waiter-call seam in public.controller)
 *   low_stock / expiring_stock → owner + manager
 *
 * sendPushToStaffByRole already no-ops when VAPID keys are absent, so no extra
 * plan gate is needed here — it degrades gracefully with no subscriptions.
 */
const PUSH_ROLES = {
  pwa_order:      ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain'],
  order_punched:  ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain'],
  bill_asked:     ['owner', 'manager', 'captain', 'supervisor', 'cashier'],
  waiter_call:    ['owner', 'manager', 'captain', 'supervisor', 'cashier'],
  order_ready:    ['owner', 'manager', 'captain', 'supervisor', 'cashier'],
  low_stock:      ['owner', 'manager'],
  expiring_stock: ['owner', 'manager'],
  cash_register_open:  ['owner', 'manager', 'cashier'],
  cash_register_close: ['owner', 'manager', 'cashier'],
};

const DASHBOARD_BASE_URL = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

export function orderNotificationType(order) {
  const src = order?.source || order?.createdVia || '';
  if (order?.orderType === 'counter' || STAFF_SOURCES.includes(src)) return 'order_punched';
  return 'pwa_order';
}

function emit(io, restaurantId, event, payload) {
  try { io?.to?.(`restaurant:${restaurantId}`)?.emit?.(event, payload); } catch { /* best-effort */ }
}

/**
 * Fire web push for a genuinely-new notification doc.
 * Called ONLY after Notification.create() succeeds — not on dedupe or race-condition paths.
 * Errors are caught and logged so push failures never throw into createNotification.
 */
function fireStaffPush(doc) {
  const roles = PUSH_ROLES[doc.type];
  if (!roles) return; // unknown type — no push
  const deepLink = doc.deepLink || '/dashboard';
  const url = deepLink.startsWith('http') ? deepLink : `${DASHBOARD_BASE_URL}${deepLink}`;
  sendPushToStaffByRole(String(doc.restaurantId), roles, {
    title: doc.title,
    body: doc.body || '',
    url,
    tag: doc.type,
  }).catch((err) => console.error('[push] createNotification push failed', doc.type, err.message));
}

export async function createNotification(io, opts) {
  const { restaurantId, type, refId = null } = opts;
  // Dedupe: don't create a 2nd open notification for the same (type, refId)
  if (refId) {
    const existing = await Notification.findOne({ restaurantId, type, refId, status: { $ne: 'resolved' } });
    if (existing) return existing;
  }
  try {
    const doc = await Notification.create({
      restaurantId, type,
      title: opts.title, body: opts.body || '',
      severity: opts.severity || 'info',
      refType: opts.refType || null, refId,
      deepLink: opts.deepLink || null, meta: opts.meta || {},
      lastAlertedAt: new Date(),
    });
    emit(io, restaurantId, 'notification:new', doc.toObject());
    // Fire web push only for the genuinely-new doc (dedupe and race paths return above).
    fireStaffPush(doc);
    return doc;
  } catch (err) {
    // Race backstop: another concurrent writer beat us to the insert.
    // Return the existing open doc instead of throwing. Do NOT fire push here.
    if (err.code === 11000) {
      return Notification.findOne({ restaurantId, type, refId, status: { $ne: 'resolved' } });
    }
    throw err;
  }
}

export async function markRead(io, id, restaurantId) {
  // Scope the update to the owning restaurant (defense in depth against cross-tenant writes).
  // restaurantId is optional for backward-compat callers that don't have it.
  const filter = restaurantId ? { _id: id, restaurantId } : { _id: id };
  const doc = await Notification.findOneAndUpdate(filter, { status: 'read', readAt: new Date() }, { new: true });
  if (doc) emit(io, doc.restaurantId, 'notification:updated', { id: String(doc._id), status: 'read' });
  return doc;
}

export async function markAllRead(io, restaurantId) {
  const res = await Notification.updateMany({ restaurantId, status: 'unread' }, { status: 'read', readAt: new Date() });
  if (res.modifiedCount > 0) emit(io, restaurantId, 'notification:updated', { status: 'read', all: true });
}

export async function resolveByRef(io, { restaurantId, type, refId }) {
  const res = await Notification.updateMany(
    { restaurantId, type, refId, status: { $ne: 'resolved' } },
    { status: 'resolved', resolvedAt: new Date() }
  );
  if (res.modifiedCount > 0) emit(io, restaurantId, 'notification:updated', { type, refId: String(refId), status: 'resolved' });
  return res.modifiedCount;
}

export async function listNotifications({ restaurantId, status, limit = 50 }) {
  const q = { restaurantId };
  if (status) {
    // Explicit status filter — honour exactly what the caller requested
    q.status = status;
  } else {
    // Default: exclude resolved; return unread + read only
    q.status = { $ne: 'resolved' };
  }
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}
