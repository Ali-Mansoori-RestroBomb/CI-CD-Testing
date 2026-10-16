import Order from '../../models/Order.js';

/**
 * K1 (#174): a bill that closes a table session ends the kitchen's interest in
 * every order of it — close their open queue entries as 'done'. Never
 * flag-checked (closing never is; with no rows it is a no-op). Fully soft:
 * callers fire-and-forget this AFTER responding, and it never rejects.
 *
 * Pass `orderIds` directly, or `sessionId` to close every order of the session.
 */
export async function closeQueueForBilling({ restaurantId, sessionId = null, orderIds = null }) {
  try {
    let ids = orderIds;
    if (!ids) {
      const rows = await Order.find({ restaurantId, sessionId }).select('_id').lean();
      ids = rows.map((r) => r._id);
    }
    if (!ids.length) return 0;
    const { getChefQueue } = await import('./chefQueue.instance.js');
    const queue = getChefQueue();
    let closed = 0;
    for (const id of ids) closed += (await queue.closeOrder({ orderId: String(id) }, 'done')) || 0;
    return closed;
  } catch (err) {
    console.error('[chef-queue] could not close queue entries on billing:', err.message);
    return 0;
  }
}
