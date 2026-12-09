/**
 * Build the Hinglish "serve-ready" floor notification for a dine-in/room order.
 * Pure — used on the ready transition to tell floor staff to pick up and serve.
 */
export function serveReadyNotice(order) {
  const isRoom = order?.tableType === 'room';
  const label =
    order?.tableNumber != null
      ? `${isRoom ? 'Room' : 'Table'} ${order.tableNumber}`
      : order?.orderNumber
        ? `Order ${order.orderNumber}`
        : isRoom
          ? 'Room'
          : 'Table';
  return {
    title: 'Order ready to serve',
    body: `${label} ka order ready hai — serve karo`,
  };
}
