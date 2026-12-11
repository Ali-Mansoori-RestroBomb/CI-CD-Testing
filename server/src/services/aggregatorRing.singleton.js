import mongoose from 'mongoose';
import { createRingService } from './aggregatorRing.service.js';
import { getSocketEmitter } from '../sockets/order.socket.js';

let instance = null;

/**
 * Default timeout handler: if the order is still `pending_approval` when the
 * ring's hard cap elapses, flip it to `cancelled` and record an
 * `auto_cancelled` AggregatorAlert. If the order has already transitioned,
 * this is a no-op (the ring cancel() path should have run, but we stay
 * defensive here).
 */
async function onTimeout(orderId, restaurantId) {
  const Order = mongoose.model('Order');
  const AggregatorAlert = mongoose.model('AggregatorAlert');
  const order = await Order.findById(orderId);
  if (!order) return;
  if (order.status !== 'pending_approval') return;

  order.status = 'cancelled';
  await order.save();
  await AggregatorAlert.create({
    restaurantId,
    orderId,
    type: 'auto_cancelled',
    payload: { reason: 'no_response_timeout' },
  });
}

/**
 * Returns the process-wide ring service singleton. Memoized — callers always
 * receive the same instance so timers started from one module can be
 * cancelled from another.
 */
export function getRingService() {
  if (!instance) {
    instance = createRingService({
      emit: (restaurantId, event, payload) =>
        getSocketEmitter()(restaurantId, event, payload),
      onTimeout,
    });
  }
  return instance;
}

/** Test-only helper: reset the memoized singleton. */
export function __resetRingSingletonForTests() {
  instance = null;
}

export default { getRingService };
