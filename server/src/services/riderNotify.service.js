/**
 * Everything a rider is told about a run goes through here.
 *
 * Two transports: the /rider socket (instant, needs the app open) and Web Push
 * (reaches a phone in a pocket). Call sites must never touch io or webpush
 * directly — that is how one of them ends up forgotten on a new code path.
 *
 * Never throws. A rider not hearing about an assignment is bad; an assignment
 * failing because a push endpoint 410'd is worse.
 */
import { emitToRider } from '../sockets/order.socket.js';
import { sendPushToRider } from './push.service.js';

const TITLES = {
  assigned: 'New delivery assigned',
  unassigned: 'Delivery reassigned',
  dispatched: 'Delivery started',
};

/** Compact wire payload — the rider's list only needs these fields. */
export function buildRiderEvent(kind, order) {
  return {
    kind,
    orderId: order?._id?.toString?.() || order?._id || null,
    orderNumber: order?.orderNumber ?? null,
    tokenNumber: order?.tokenNumber ?? null,
    status: order?.status ?? null,
    total: order?.total ?? null,
    address: order?.delivery?.address ?? null,
    at: new Date().toISOString(),
  };
}

function pushBody(kind, ev) {
  const ref = ev.tokenNumber != null ? `#${ev.tokenNumber}` : (ev.orderNumber || 'Order');
  if (kind === 'assigned') return `${ref}${ev.address ? ` · ${ev.address}` : ''}`;
  if (kind === 'unassigned') return `${ref} is no longer yours`;
  return `${ref} is on the way`;
}

/**
 * @param {string} riderId
 * @param {'assigned'|'unassigned'|'dispatched'} kind
 * @param {{ order: object }} ctx
 */
export async function notifyRider(riderId, kind, { order } = {}) {
  if (!riderId) return;
  const ev = buildRiderEvent(kind, order);
  try {
    emitToRider(riderId.toString?.() || riderId, `delivery:${kind}`, ev);
  } catch (err) {
    console.warn('[riderNotify] socket emit failed (non-fatal):', err?.message);
  }
  // Unassignment is the one case we do NOT push — a buzz saying "never mind"
  // while riding is noise. The socket updates the list if the app is open.
  if (kind === 'unassigned') return;
  try {
    await sendPushToRider(riderId, {
      title: TITLES[kind] || 'Delivery update',
      body: pushBody(kind, ev),
      tag: `delivery-${ev.orderId}`,
    });
  } catch (err) {
    console.warn('[riderNotify] push failed (non-fatal):', err?.message);
  }
}
