// client/src/components/owner/useCancelOrder.js
// Shared whole-order cancel flow (with the settled-password gate + inventory restore).
// Encapsulates the state machine the OrderDetailDrawer used inline, so the Orders page
// rows can reuse the exact same behavior. Pairs with <CancelOrderModal/>.

import { useState, useCallback } from 'react';
import { cancelOrder } from '../../api/orders.js';

export const CANCEL_TERMINAL = ['cancelled', 'served', 'delivered'];

/** An order can be cancelled unless it's in a terminal state. */
export function canCancelOrder(order) {
  return !!order && !CANCEL_TERMINAL.includes(order.status);
}

/** Settled = the order's own payment OR its table session payment is 'paid'. */
export function isOrderSettled(order) {
  return order?.payment?.status === 'paid' || order?.session?.payment?.status === 'paid';
}

/**
 * useCancelOrder({ restaurantId, onCancelled })
 *   onCancelled(orderId, updatedOrder) — called after a successful cancel.
 * Returns { target, busy, error, needsPassword, open, close, confirm }.
 */
export function useCancelOrder({ restaurantId, onCancelled }) {
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);

  const open = useCallback((order) => {
    setTarget(order);
    setNeedsPassword(isOrderSettled(order));
    setError('');
  }, []);

  const close = useCallback(() => {
    if (busy) return;
    setTarget(null);
    setError('');
  }, [busy]);

  const confirm = useCallback(async ({ reason, password }) => {
    if (!target) return;
    if (needsPassword && !password) {
      setError('Enter your account password to cancel a settled order.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await cancelOrder(restaurantId, target._id, { reason, password });
      onCancelled?.(target._id, data?.order);
      setTarget(null);
    } catch (err) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.error || 'Failed to cancel order';
      if (status === 403) {
        // Session-settled — reveal the password field and prompt a re-submit.
        setNeedsPassword(true);
        setError('This order is settled — enter your password to cancel.');
      } else {
        setError(msg); // 401 wrong password / 400 not cancellable / other
      }
    } finally {
      setBusy(false);
    }
  }, [target, needsPassword, restaurantId, onCancelled]);

  return { target, busy, error, needsPassword, open, close, confirm };
}
