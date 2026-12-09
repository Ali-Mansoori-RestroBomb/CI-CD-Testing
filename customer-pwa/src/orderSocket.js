import { io } from 'socket.io-client';

const baseURL =
  import.meta.env.VITE_SOCKET_URL ||
  (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1').replace(/\/api\/v1.*$/, '') ||
  'http://localhost:5000';

/**
 * Connect to /customer namespace and join order room for real-time status.
 * Returns cleanup function.
 */
export function subscribeOrderStatus(orderId, onStatusUpdate) {
  if (!orderId) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join_order', { orderId: String(orderId) });
  });
  socket.on('order:updated', (order) => {
    if (order && order.status != null) {
      onStatusUpdate(order.status, order.waveProgress || null, order);
    }
  });
  return () => {
    socket.disconnect();
  };
}

/**
 * Connect to /customer namespace and join table room.
 * - onSessionClosed(payload): when restaurant closes session.
 * - onPaymentCompleted(payload): when post-pay payment is completed (session paid).
 * Returns cleanup function.
 */
export function subscribeTableSession(restaurantId, tableId, onSessionClosed, onPaymentCompleted, onBillUpdated) {
  if (!restaurantId || !tableId) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join_table', {
      restaurantId: String(restaurantId),
      tableId: String(tableId),
    });
  });
  socket.on('session:closed', (payload) => {
    if (typeof onSessionClosed === 'function') onSessionClosed(payload);
  });
  socket.on('payment:completed', (payload) => {
    if (typeof onPaymentCompleted === 'function') onPaymentCompleted(payload);
  });
  socket.on('session:bill_updated', (payload) => {
    if (typeof onBillUpdated === 'function') onBillUpdated(payload);
  });
  return () => {
    socket.disconnect();
  };
}

/**
 * Connect to /customer namespace and join group room; on group:cart_updated call onCartUpdated(payload).
 * Returns cleanup function.
 */
export function subscribeGroupCart(groupId, onCartUpdated) {
  if (!groupId) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join_group', { groupId: String(groupId) });
  });
  socket.on('group:cart_updated', (payload) => {
    if (payload && typeof onCartUpdated === 'function') onCartUpdated(payload);
  });
  return () => {
    socket.disconnect();
  };
}

/**
 * Connect to /customer namespace, join session room, and listen for order:ready_at_table.
 * When any order at the table is ready, callback is called with { orderNumber, tableNumber, status }.
 * Returns cleanup function.
 */
export function subscribeTableOrderReady(sessionId, callback) {
  if (!sessionId) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join', `session:${String(sessionId)}`);
  });
  socket.on('order:ready_at_table', (payload) => {
    if (payload && typeof callback === 'function') callback(payload);
  });
  return () => {
    socket.off('order:ready_at_table');
    socket.disconnect();
  };
}

/**
 * Connect to /customer namespace and join menu room for live availability updates.
 * Fires onChanged({ restaurantId, ts, changes: [{ menuItemId, reason }] }) whenever the
 * server flips a dish on/off (stock-driven or manual).
 */
export function subscribeMenuAvailability(restaurantId, onChanged) {
  if (!restaurantId) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join_menu', { restaurantId: String(restaurantId) });
  });
  socket.on('menu:availability_changed', (payload) => {
    if (payload && typeof onChanged === 'function') onChanged(payload);
  });
  return () => {
    socket.off('menu:availability_changed');
    socket.disconnect();
  };
}

/**
 * Connect to /customer namespace and join waitlist-entry room for real-time status.
 * When server emits waitlist:status (e.g. seated/cancelled), onStatus(payload) is called.
 * Use with polling fallback for position/ETA updates.
 * Returns cleanup function.
 */
export function subscribeWaitlistEntry(entryId, viewToken, onStatus) {
  if (!entryId || !viewToken) return () => {};
  const socket = io(`${baseURL}/customer`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });
  socket.on('connect', () => {
    socket.emit('join_waitlist_entry', { entryId: String(entryId), viewToken: String(viewToken) });
  });
  socket.on('waitlist:status', (payload) => {
    if (payload && typeof onStatus === 'function') onStatus(payload);
  });
  return () => {
    socket.off('waitlist:status');
    socket.disconnect();
  };
}
