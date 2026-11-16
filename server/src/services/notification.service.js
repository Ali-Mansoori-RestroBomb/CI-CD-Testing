import Notification from '../models/Notification.js';
import { sendPushToStaffByRole, sendPushToStaffUser } from './push.service.js';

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
  // The audience when a task is assigned to a ROLE rather than a person. When
  // it is assigned to a person, doc.userId is set and fireStaffPush routes to
  // them instead — these roles are the fallback, not the default.
  ops_task_assigned:  ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'],
  // Submissions and flags are review traffic: they go to the people who review.
  ops_task_submitted: ['owner', 'manager'],
  ops_task_flagged:   ['owner', 'manager'],
  // A rule firing in `escalate` mode waiting for a decision.
  ops_case_pending:   ['owner', 'manager'],
  // A case about a manager: never ping the person it is about.
  ops_case_pending_owner: ['owner'],
  ops_overdue:            ['owner'],
  staff_request:          ['owner'],
  // Utility bill reminders: the people who pay the bills.
  bill_due:               ['owner', 'manager'],
  bill_overdue:           ['owner', 'manager'],
};

/**
 * Who may SEE a type in-app, where narrower than the whole restaurant. Stored
 * on the doc as `audienceRoles`; PUSH_ROLES above only narrows the push.
 */
const AUDIENCE_ROLES = {
  ops_case_pending_owner: ['owner'],
  ops_overdue: ['owner'],
  staff_request: ['owner'],
  bill_due: ['owner', 'manager'],
  bill_overdue: ['owner', 'manager'],
};

/** Filter clause: rows with no audience, or one that includes `role`. */
function audienceClause(role) {
  return { $or: [{ audienceRoles: { $exists: false } }, { audienceRoles: null }, { audienceRoles: { $size: 0 } }, { audienceRoles: role }] };
}

const DASHBOARD_BASE_URL = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

/**
 * `staffPunch`: the caller KNOWS a staff member created this order (the POS
 * punch endpoint). Without it, a POS table or delivery punch — saved as
 * source 'direct', orderType dine_in/delivery — read as a customer order and
 * raised a high-severity "New PWA order" on every punch. Deliberately not
 * inferred from order.intake: that field is client-supplied on the public
 * endpoint, and a mislabelled customer order must never lose its alert.
 */
export function orderNotificationType(order, { staffPunch = false } = {}) {
  if (staffPunch) return 'order_punched';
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
  const deepLink = doc.deepLink || '/dashboard';
  const url = deepLink.startsWith('http') ? deepLink : `${DASHBOARD_BASE_URL}${deepLink}`;
  const payload = { title: doc.title, body: doc.body || '', url, tag: doc.type };

  // A doc addressed to one person goes to that person and NOT to their role.
  // Sending both would defeat the whole point of the userId field: the twelve
  // other people would still be pinged for one person's job.
  if (doc.userId) {
    sendPushToStaffUser(String(doc.restaurantId), doc.userId, payload)
      .catch((err) => console.error('[push] createNotification user push failed', doc.type, err.message));
    return;
  }

  const roles = PUSH_ROLES[doc.type];
  if (!roles) return; // unknown type — no push
  sendPushToStaffByRole(String(doc.restaurantId), roles, payload)
    .catch((err) => console.error('[push] createNotification push failed', doc.type, err.message));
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
      userId: opts.userId || null,
      title: opts.title, body: opts.body || '',
      severity: opts.severity || 'info',
      refType: opts.refType || null, refId,
      deepLink: opts.deepLink || null, meta: opts.meta || {},
      audienceRoles: opts.audienceRoles || AUDIENCE_ROLES[type],
      lastAlertedAt: new Date(),
    });
    // No owner-only socket room exists, and the restaurant room holds every
    // staff session — so an audience-restricted row is not broadcast live at
    // all. Its audience sees it on the next fetch (and gets the push).
    if (!doc.audienceRoles?.length) emit(io, restaurantId, 'notification:new', doc.toObject());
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

export async function markRead(io, id, restaurantId, role = null) {
  // Scope the update to the owning restaurant (defense in depth against cross-tenant writes).
  // restaurantId is optional for backward-compat callers that don't have it.
  const filter = restaurantId ? { _id: id, restaurantId } : { _id: id };
  if (role) Object.assign(filter, audienceClause(role));
  const doc = await Notification.findOneAndUpdate(filter, { status: 'read', readAt: new Date() }, { new: true });
  if (doc) emit(io, doc.restaurantId, 'notification:updated', { id: String(doc._id), status: 'read' });
  return doc;
}

export async function markAllRead(io, restaurantId, role = null) {
  const filter = { restaurantId, status: 'unread', ...(role ? audienceClause(role) : {}) };
  const res = await Notification.updateMany(filter, { status: 'read', readAt: new Date() });
  if (res.modifiedCount > 0) emit(io, restaurantId, 'notification:updated', { status: 'read', all: true });
}

export async function resolveByRef(io, { restaurantId, type, refId }) {
  const res = await Notification.updateMany(
    { restaurantId, type, refId, status: { $ne: 'resolved' } },
    { status: 'resolved', resolvedAt: new Date() }
  );
  // An audience-restricted type was never broadcast; announcing its resolution
  // to the whole room would reveal it existed.
  if (res.modifiedCount > 0 && !AUDIENCE_ROLES[type]) emit(io, restaurantId, 'notification:updated', { type, refId: String(refId), status: 'resolved' });
  return res.modifiedCount;
}

/** `role`: the caller's role; rows whose `audienceRoles` excludes it are hidden.
 *  No role means no caller to hide anything from (internal use). */
export async function listNotifications({ restaurantId, status, limit = 50, userId = null, role = null }) {
  const q = { restaurantId };
  if (status) {
    // Explicit status filter — honour exactly what the caller requested
    q.status = status;
  } else {
    // Default: exclude resolved; return unread + read only
    q.status = { $ne: 'resolved' };
  }
  // Restaurant-wide docs (userId null) plus this person's own. A caller that
  // passes no userId keeps the old behaviour and sees everything — which is
  // what every existing caller expects, and why this needs no migration.
  if (userId) q.$or = [{ userId: null }, { userId }];
  if (role) q.$and = [audienceClause(role)];
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}
