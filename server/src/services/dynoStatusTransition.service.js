import Order from '../models/Order.js';

const VALID_TARGET_CODES = new Set([1, 3, 5]);

/**
 * Mark an Order with a target Dyno status code that the polling endpoint
 * will return on Dyno's next poll. Used when operator clicks Accept/Ready/Reject.
 *
 * @param {string|ObjectId} orderId
 * @param {1|3|5} targetCode
 * @returns {{ ok: boolean, currentCode?: number, reason?: string }}
 */
export async function setDynoTargetStatus(orderId, targetCode) {
  if (!VALID_TARGET_CODES.has(targetCode)) {
    return { ok: false, reason: `invalid target code ${targetCode}` };
  }
  const order = await Order.findOneAndUpdate(
    { _id: orderId, externalVendor: { $in: ['swiggy', 'zomato'] } },
    { $set: { dynoStatusCode: targetCode, dynoStatusUpdatedAt: new Date() } },
    { new: true }
  );
  if (!order) return { ok: false, reason: 'order not found or not aggregator-sourced' };
  return { ok: true, currentCode: order.dynoStatusCode };
}
