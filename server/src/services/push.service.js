import webpush from 'web-push';
import PushSubscriptionModel from '../models/PushSubscription.js';
import MarketingPushSubscriptionModel from '../models/MarketingPushSubscription.js';
import OwnerPushSubscriptionModel from '../models/OwnerPushSubscription.js';
import GroupMemberPushSubscriptionModel from '../models/GroupMemberPushSubscription.js';
import RiderPushSubscriptionModel from '../models/RiderPushSubscription.js';
import Table from '../models/Table.js';

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const PWA_BASE_URL = process.env.PWA_URL || process.env.CLIENT_URL || '';
const DASHBOARD_BASE_URL = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webpush.setVapidDetails('mailto:support@tableos.app', VAPID_PUBLIC, VAPID_PRIVATE);
}

/**
 * What to do when a push service rejects a send.
 *
 * 404/410: the browser unsubscribed — delete now (unchanged).
 * 400/403: permanent-looking (malformed subscription; FCM 403
 *   "VapidPkHashMismatch" for a subscription made under other VAPID keys) —
 *   these never recover, and were retried on every notification forever. But a
 *   403 is ALSO what OUR misconfiguration looks like, for every subscription at
 *   once, so they are counted and a subscription is deleted only after
 *   PRUNE_AFTER_FAILURES rejections spread over at least PRUNE_AFTER_MS. One bad
 *   deploy can't wipe everyone's subscriptions; a truly dead one goes within a
 *   day or two.
 * Anything else (5xx, 429, network): transient — log only.
 */
const PERMANENT_REJECT = new Set([400, 403]);
const PRUNE_AFTER_FAILURES = 3;
const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000;

function endpointHost(endpoint) {
  try { return new URL(endpoint).host; } catch { return 'unknown'; }
}

async function handleSendFailure(Model, doc, err, label, ctx) {
  const status = err?.statusCode;
  if (status === 404 || status === 410) {
    await Model.deleteOne({ _id: doc._id }).catch(() => {});
    return;
  }
  const host = endpointHost(doc.subscription?.endpoint);
  if (PERMANENT_REJECT.has(status)) {
    const now = new Date();
    const firstAt = doc.pushFailure?.firstAt ? new Date(doc.pushFailure.firstAt) : now;
    const count = (doc.pushFailure?.count || 0) + 1;
    if (count >= PRUNE_AFTER_FAILURES && now - firstAt >= PRUNE_AFTER_MS) {
      await Model.deleteOne({ _id: doc._id }).catch(() => {});
      console.warn(`[push] ${label}: removed subscription ${doc._id} (${host}) after ${count} rejections, last status ${status}`, ctx);
      return;
    }
    await Model.updateOne(
      { _id: doc._id },
      { $set: { 'pushFailure.count': count, 'pushFailure.firstAt': firstAt, 'pushFailure.lastAt': now, 'pushFailure.lastStatus': status } }
    ).catch(() => {});
  }
  const detail = err?.body ? String(err.body).slice(0, 160) : err?.message;
  console.error(`[push] ${label} failed`, ctx, `status=${status ?? 'n/a'} host=${host}`, detail);
}

/** A success after rejections clears the counter; healthy docs are never written. */
async function clearSendFailure(Model, doc) {
  if (doc.pushFailure?.count) {
    await Model.updateOne({ _id: doc._id }, { $unset: { pushFailure: 1 } }).catch(() => {});
  }
}

function isQuietHoursIST() {
  const hour = Number(
    new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false })
  );
  return hour >= 23 || hour < 7;
}

export function isPushConfigured() {
  return !!(VAPID_PUBLIC && VAPID_PRIVATE);
}

/** Short TTL causes FCM/APNs to drop the message quickly when the device is idle—user sees nothing until the app opens (Socket). */
const URGENT_PUSH_OPTIONS = { TTL: 86400, urgency: 'high' };

/**
 * Get restaurantId + tableToken for an order so notification click opens PWA session.
 */
export async function getOrderPushContext(order) {
  const restaurantId = order.restaurantId?.toString?.() || order.restaurantId;
  if (!restaurantId) return {};
  if (order.orderType === 'delivery') return { restaurantId, tableToken: 'delivery' };
  if (order.tableId) {
    const table = await Table.findById(order.tableId).select('qrToken').lean();
    if (table?.qrToken) return { restaurantId, tableToken: table.qrToken };
  }
  return { restaurantId };
}

/**
 * Build PWA URL so notification click opens the session (orders page).
 * tableToken is the table qrToken for dine-in, or 'delivery' for delivery.
 */
export function buildOrderNotificationUrl(restaurantId, tableToken) {
  if (!PWA_BASE_URL || !restaurantId || !tableToken) return '';
  const base = PWA_BASE_URL.replace(/\/$/, '');
  if (tableToken === 'delivery') {
    return `${base}/r/${restaurantId}/delivery/orders`;
  }
  return `${base}/r/${restaurantId}/t/${tableToken}/orders`;
}

export async function sendPushForOrder(orderId, title, body, data = {}) {
  if (!isPushConfigured()) return;
  if (isQuietHoursIST()) {
    console.log('[push] Quiet hours (23:00–07:00 IST), skipping order push', orderId);
    return;
  }
  const out = { ...data };
  if (!out.url && out.restaurantId && out.tableToken) {
    out.url = buildOrderNotificationUrl(out.restaurantId, out.tableToken);
  }
  if (out.url) {
    out.tag = out.tag ?? `order-${orderId}`;
  }
  const subs = await PushSubscriptionModel.find({ orderId }).lean();
  const payload = JSON.stringify({ title, body, ...out });
  for (const doc of subs) {
    if ((doc.sentCount ?? 0) >= 3) continue;
    try {
      await webpush.sendNotification(
        {
          endpoint: doc.subscription.endpoint,
          keys: doc.subscription.keys,
        },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await PushSubscriptionModel.updateOne({ _id: doc._id }, { $inc: { sentCount: 1 } });
      await clearSendFailure(PushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(PushSubscriptionModel, doc, err, 'Order push', orderId);
    }
  }
}

export async function saveSubscription(orderId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await PushSubscriptionModel.create({
    orderId,
    subscription: {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
    },
  });
}

export async function saveMarketingSubscription(restaurantId, subscription, metadata = {}) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  const doc = {
    restaurantId,
    subscription: {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
    },
  };
  if (metadata.customerPhone != null) doc.customerPhone = String(metadata.customerPhone).trim().slice(0, 20) || undefined;
  if (metadata.lastOrderedAt != null) doc.lastOrderedAt = metadata.lastOrderedAt instanceof Date ? metadata.lastOrderedAt : new Date(metadata.lastOrderedAt);
  if (metadata.orderCount != null) doc.orderCount = Math.max(0, Number(metadata.orderCount)) || 0;
  if (metadata.dietaryPref != null) doc.dietaryPref = String(metadata.dietaryPref).trim().slice(0, 50) || undefined;
  if (metadata.subscribedAt != null) doc.subscribedAt = metadata.subscribedAt instanceof Date ? metadata.subscribedAt : new Date(metadata.subscribedAt);
  await MarketingPushSubscriptionModel.findOneAndUpdate(
    { restaurantId, 'subscription.endpoint': subscription.endpoint },
    { $set: doc },
    { upsert: true, new: true }
  );
}

export async function sendPushForMarketing(restaurantId, title, body, options = {}) {
  if (!isPushConfigured()) return;
  if (isQuietHoursIST()) {
    console.log('[push] Quiet hours (23:00–07:00 IST), skipping marketing push', restaurantId);
    return;
  }
  const { targetUrl, segment = 'all' } = options;
  const url = targetUrl && String(targetUrl).trim()
    ? String(targetUrl).trim()
    : (PWA_BASE_URL ? `${PWA_BASE_URL.replace(/\/$/, '')}/r/${restaurantId}` : '');
  const tag = `marketing-${restaurantId}`;
  const query = { restaurantId };
  const now = Date.now();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
  if (segment === 'active_7d') {
    query.lastOrderedAt = { $gte: sevenDaysAgo };
  } else if (segment === 'inactive_30d') {
    query.$or = [{ lastOrderedAt: { $lt: thirtyDaysAgo } }, { lastOrderedAt: null }];
  } else if (segment === 'veg_only') {
    query.dietaryPref = 'veg';
  } else if (segment === 'high_value') {
    query.orderCount = { $gt: 5 };
  }
  const subs = await MarketingPushSubscriptionModel.find(query).lean();
  if (subs.length === 0) {
    console.warn('[push] Marketing: no subscribers for restaurant', restaurantId, ' (segment:', segment, ')');
    return;
  }
  console.log('[push] Marketing: sending to', subs.length, 'subscriber(s) for restaurant', restaurantId, '(segment:', segment, ')');
  const payload = JSON.stringify({ title, body, url, tag });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: doc.subscription.endpoint,
          keys: doc.subscription.keys,
        },
        payload,
        { TTL: 86400, urgency: 'normal' }
      );
      await clearSendFailure(MarketingPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(MarketingPushSubscriptionModel, doc, err, 'Marketing send', restaurantId);
    }
  }
}

// ---------- Owner "New Order" notifications ----------

export async function saveOwnerPushSubscription(restaurantId, userId, subscription, role = null) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await OwnerPushSubscriptionModel.findOneAndUpdate(
    { restaurantId, 'subscription.endpoint': subscription.endpoint },
    {
      $set: {
        restaurantId,
        userId: userId || null,
        role: role || null,
        subscription: {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.keys.p256dh,
            auth: subscription.keys.auth,
          },
        },
      },
    },
    { upsert: true, new: true }
  );
}

/** Web push to staff dashboard subscriptions matching any of the given roles. */
export async function sendPushToStaffByRole(restaurantId, roles, { title, body, url = '', tag = 'staff-alert' }) {
  if (!isPushConfigured() || !roles?.length) return;
  const rid = restaurantId?.toString?.() || restaurantId;
  const roleList = roles.map((r) => String(r).trim()).filter(Boolean);
  const subs = await OwnerPushSubscriptionModel.find({
    restaurantId: rid,
    role: { $in: roleList },
  }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, url, tag: `${tag}-${rid}` });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await clearSendFailure(OwnerPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(OwnerPushSubscriptionModel, doc, err, 'Staff role send', rid);
    }
  }
}

/**
 * Web push to ONE person's dashboard subscriptions.
 *
 * The sibling of sendPushToStaffByRole. OwnerPushSubscription already carries
 * `userId` alongside `role`, so this needs no new model and no new client —
 * only a different filter. Same 404/410 dead-endpoint cleanup, because a
 * stale subscription that is never pruned is retried on every future send.
 */
export async function sendPushToStaffUser(restaurantId, userId, { title, body, url = '', tag = 'staff-alert' }) {
  if (!isPushConfigured() || !userId) return;
  const rid = restaurantId?.toString?.() || restaurantId;
  const subs = await OwnerPushSubscriptionModel.find({ restaurantId: rid, userId }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, url, tag: `${tag}-${rid}` });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await clearSendFailure(OwnerPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(OwnerPushSubscriptionModel, doc, err, 'Staff user send', rid);
    }
  }
}

// ---------- Chain-console members ----------

export async function saveGroupMemberPushSubscription(groupId, memberId, subscription) {
  if (!groupId || !memberId) throw new Error('groupId and memberId are required');
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await GroupMemberPushSubscriptionModel.findOneAndUpdate(
    { memberId, 'subscription.endpoint': subscription.endpoint },
    {
      $set: {
        groupId,
        memberId,
        subscription: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
      },
    },
    { upsert: true, new: true }
  );
}

/** Web push to ONE chain member's devices. Same dead-endpoint handling as sendPushToStaffUser. */
export async function sendPushToGroupMember(memberId, { title, body, url = '', tag = 'chain-alert' }) {
  if (!isPushConfigured() || !memberId) return;
  const subs = await GroupMemberPushSubscriptionModel.find({ memberId }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, url, tag });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await clearSendFailure(GroupMemberPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(GroupMemberPushSubscriptionModel, doc, err, 'Group member send', String(memberId));
    }
  }
}

/** Remove one endpoint (unsubscribe) or, with no endpoint, every device for the member (deactivation). */
export async function removeGroupMemberPushSubscriptions(memberId, endpoint = null) {
  if (!memberId) return;
  const filter = { memberId };
  if (endpoint) filter['subscription.endpoint'] = endpoint;
  await GroupMemberPushSubscriptionModel.deleteMany(filter);
}

/**
 * Send push to restaurant owner/staff when a new order arrives.
 * Called after order:new socket emit. Does not apply quiet hours (owners want real-time alerts).
 */
export async function removeOwnerPushSubscriptionsForUser(restaurantId, userId) {
  if (!restaurantId || !userId) return;
  await OwnerPushSubscriptionModel.deleteMany({ restaurantId, userId }).catch(() => {});
}

export async function sendPushForNewOrder(restaurantId, order) {
  if (!isPushConfigured()) return;
  const orderNumber = order?.orderNumber || order?._id?.toString?.() || '?';
  const orderKey = order?._id?.toString?.() || order?.id?.toString?.() || String(orderNumber);
  const title = 'New order received';
  const body = `Order #${orderNumber} — tap to view`;
  const url = DASHBOARD_BASE_URL ? `${DASHBOARD_BASE_URL}/orders?focus=${encodeURIComponent(orderNumber)}` : '';
  // Unique tag per order: Android replaces same-tag notifications without re-alert (sound/heads-up).
  const tag = `new-order-${restaurantId}-${orderKey}`;
  const payload = JSON.stringify({ title, body, url, tag });
  const subs = await OwnerPushSubscriptionModel.find({ restaurantId }).lean();
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await clearSendFailure(OwnerPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(OwnerPushSubscriptionModel, doc, err, 'Owner new-order send', restaurantId);
    }
  }
}

// ---------- Rider (Fleet app) notifications ----------

export async function saveRiderPushSubscription(restaurantId, riderId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await RiderPushSubscriptionModel.findOneAndUpdate(
    { 'subscription.endpoint': subscription.endpoint },
    {
      $set: {
        restaurantId,
        riderId,
        subscription: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
      },
    },
    { upsert: true, new: true }
  );
}

/**
 * Web push to one rider's devices. No quiet hours: a rider is only assigned a run
 * during a shift, and a missed assignment is the failure this exists to prevent.
 */
export async function sendPushToRider(riderId, { title, body, tag = 'delivery' } = {}) {
  if (!isPushConfigured() || !riderId) return;
  const subs = await RiderPushSubscriptionModel.find({ riderId }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, tag });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
      await clearSendFailure(RiderPushSubscriptionModel, doc);
    } catch (err) {
      await handleSendFailure(RiderPushSubscriptionModel, doc, err, 'Rider send', String(riderId));
    }
  }
}
