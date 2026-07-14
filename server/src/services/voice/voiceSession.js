/**
 * Map a recognized command intent to a board action descriptor — pure, testable.
 * The action descriptor is dispatched by the (gateway) integration layer to the real
 * order endpoints / socket; keeping this mapping pure makes the loop unit-testable.
 *
 * ctx: { currentOrderId } — the order the cook is currently being called out to make.
 */
export function intentToAction(intent, ctx = {}) {
  const { currentOrderId } = ctx;
  switch (intent) {
    case 'done':
      return currentOrderId ? { action: 'mark_ready', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'next':
      return { action: 'callout_next' };
    case 'repeat':
      return { action: 'callout_repeat' };
    case 'hold':
      return currentOrderId ? { action: 'hold', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'skip':
      return { action: 'skip' };
    default:
      return { action: 'none', reason: 'unrecognized' };
  }
}
