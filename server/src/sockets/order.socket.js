import { verifyToken } from '../services/auth.service.js';
import WaitlistEntry from '../models/WaitlistEntry.js';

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
    socket.on('join', (room) => {
      if (room && typeof room === 'string' && room.startsWith('session:')) {
        socket.join(room);
      }
    });
    socket.on('join_waitlist', (payload) => {
      const restaurantId = payload?.restaurantId?.toString?.() ?? payload?.restaurantId;
      if (restaurantId && typeof restaurantId === 'string') {
        socket.join(`waitlist:${restaurantId}`);
      }
    });
    socket.on('join_waitlist_entry', async (payload) => {
      const entryId = payload?.entryId?.toString?.() ?? payload?.entryId;
      const viewToken = payload?.viewToken;
      if (!entryId || !viewToken) return;
      const entry = await WaitlistEntry.findOne({ _id: entryId }).select('viewToken').lean();
      if (entry && entry.viewToken === viewToken) {
        socket.join(`waitlist-entry:${entryId}`);
      }
    });
  });
}

/** Emit waitlist update to restaurant room and optionally to a specific entry room. */
export function emitWaitlistUpdate(io, restaurantId, payload) {
  if (!io) return;
  io.to(`waitlist:${restaurantId}`).emit('waitlist:updated', payload);
}

/** Emit status for a single waitlist entry (for customer watching that entry). */
export function emitWaitlistEntryStatus(io, entryId, payload) {
  if (!io) return;
  io.of('/customer').to(`waitlist-entry:${entryId}`).emit('waitlist:status', payload);
}
