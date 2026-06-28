import Notification from '../models/Notification.js';

function emit(io, restaurantId, event, payload) {
  try { io?.to?.(`restaurant:${restaurantId}`)?.emit?.(event, payload); } catch { /* best-effort */ }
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
    return doc;
  } catch (err) {
    // Race backstop: another concurrent writer beat us to the insert.
    // Return the existing open doc instead of throwing.
    if (err.code === 11000) {
      return Notification.findOne({ restaurantId, type, refId, status: { $ne: 'resolved' } });
    }
    throw err;
  }
}

export async function markRead(io, id) {
  const doc = await Notification.findByIdAndUpdate(id, { status: 'read', readAt: new Date() }, { new: true });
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
  if (status) q.status = status;
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}
