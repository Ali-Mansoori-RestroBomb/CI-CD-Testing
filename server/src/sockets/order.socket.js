import { verifyToken } from '../services/auth.service.js';

export function attachOrderSocket(io) {
  // Authenticated restaurant/owner/kitchen connections
  io.on('connection', (socket) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      socket.disconnect(true);
      return;
    }
    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      socket.disconnect(true);
      return;
    }
    const restaurantId = payload.restaurantId;
    if (!restaurantId) {
      socket.disconnect(true);
      return;
    }
    socket.join(`restaurant:${restaurantId}`);
  });

  // Customer namespace: no auth; join by orderId or table for status/session updates
  const customerNs = io.of('/customer');
  customerNs.on('connection', (socket) => {
    socket.on('join_order', (payload) => {
      const orderId = payload?.orderId;
      if (orderId && typeof orderId === 'string') {
        socket.join(`order:${orderId}`);
      }
    });
    socket.on('join_table', (payload) => {
      const restaurantId = payload?.restaurantId?.toString?.() ?? payload?.restaurantId;
      const tableId = payload?.tableId?.toString?.() ?? payload?.tableId;
      if (restaurantId && tableId) {
        socket.join(`table:${restaurantId}:${tableId}`);
      }
    });
    socket.on('join_group', (payload) => {
      const groupId = payload?.groupId?.toString?.() ?? payload?.groupId;
      if (groupId && typeof groupId === 'string') {
        socket.join(`group:${groupId}`);
      }
    });
  });
}
