import { verifyToken } from '../services/auth.service.js';
import { AUTH_COOKIE } from '../services/cookieAuth.js';
import { isActiveAdmin } from '../middleware/auth.middleware.js';
import { getIO } from './io.js';
import { supportRoom, ADMIN_POOL_ROOM, adminTicketRoom, adminUserRoom } from './rooms.js';
import SupportTicket from '../models/SupportTicket.js';
import Restaurant from '../models/Restaurant.js';
import { setNotifier, ownerMessageView } from '../services/supportChat.service.js';

const ADMIN_ROLES = new Set(['root', 'support', 'sales']);

export function parseCookie(header, name) {
  if (!header || typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try { return decodeURIComponent(raw); } catch { return raw; }
  }
  return null;
}

const ageOf = (t) => (t.createdAt ? Date.now() - new Date(t.createdAt).getTime() : 0);

/**
 * What every support_chat admin may see: restaurant, category, priority,
 * claimant, age, status. The subject and last-message preview are shown only
 * while a ticket is open (so admins can triage); once claimed, only the
 * claimant (or root, via support:watch) reads the conversation.
 */
export function poolRow(t, restaurantName) {
  const triage = t.status === 'open' ? { subject: t.subject, lastMessagePreview: t.lastMessagePreview } : {};
  return {
    ...triage,
    _id: String(t._id),
    restaurantId: String(t.restaurantId?._id || t.restaurantId),
    restaurantName: restaurantName ?? t.restaurantId?.name,
    channel: t.channel,
    category: t.category,
    priority: t.priority,
    status: t.status,
    claimedBy: t.claimedBy ? String(t.claimedBy) : null,
    claimedByName: t.claimedByName || null,
    claimedByRole: t.claimedByRole || null,
    createdAt: t.createdAt,
    ageMs: ageOf(t),
  };
}

/** What the restaurant may see of its own ticket. */
export function ownerView(t) {
  return {
    _id: String(t._id), channel: t.channel, status: t.status, claimedByName: t.claimedByName || null,
    ownerUnread: t.ownerUnread, resolvedAt: t.resolvedAt || null,
  };
}

/** Drop every live /admin socket an admin holds (deactivation): the handshake check only runs on connect. */
export function disconnectAdmin(adminId) {
  const io = getIO();
  if (io) io.of('/admin').in(adminUserRoom(String(adminId))).disconnectSockets(true);
}

export async function listOnlineAdmins() {
  const io = getIO();
  if (!io) return [];
  const sockets = await io.of('/admin').in(ADMIN_POOL_ROOM).fetchSockets();
  const byId = new Map();
  for (const s of sockets) if (s.data?.adminId) byId.set(s.data.adminId, { id: s.data.adminId, name: s.data.adminName, role: s.data.adminRole });
  return [...byId.values()];
}

// Tickets arrive unpopulated, so names are looked up here. Small TTL cache.
const NAME_TTL_MS = 5 * 60 * 1000;
const NAME_MAX = 500;
const nameCache = new Map();

async function restaurantNameOf(ticket) {
  if (ticket.restaurantId?.name) return ticket.restaurantId.name;
  const id = String(ticket.restaurantId?._id || ticket.restaurantId || '');
  if (!/^[a-f\d]{24}$/i.test(id)) return undefined;
  const hit = nameCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.name;
  const r = await Restaurant.findById(id).select('name').lean();
  if (nameCache.size >= NAME_MAX) nameCache.delete(nameCache.keys().next().value);
  nameCache.set(id, { name: r?.name, exp: Date.now() + NAME_TTL_MS });
  return r?.name;
}

/** Pool emits wait for the name; fire-and-forget, falls back to no name. */
function emitPoolRow(ticket, poolEvent) {
  restaurantNameOf(ticket)
    .catch((err) => { console.error('[support.socket] restaurant name lookup failed:', err.message); return undefined; })
    .then((name) => {
      const io = getIO();
      if (io) io.of('/admin').to(ADMIN_POOL_ROOM).emit(poolEvent, { row: poolRow(ticket, name) });
    })
    .catch((err) => console.error('[support.socket] pool emit failed:', err.message));
}

function dispatch(event, { ticket, message, previousAdminId } = {}) {
  const io = getIO();
  if (!io || !ticket) return;
  const admin = io.of('/admin');
  const rid = String(ticket.restaurantId?._id || ticket.restaurantId);
  const tid = String(ticket._id);
  switch (event) {
    case 'message':
      // visibility 'admin' (the auto-attached context note) is for admins only.
      if (message?.visibility !== 'admin') io.to(supportRoom(rid)).emit('support:message', { ticketId: tid, channel: ticket.channel, message: ownerMessageView(message) });
      admin.to(adminTicketRoom(tid)).emit('support:message', { ticketId: tid, message });
      if (ticket.status === 'open') emitPoolRow(ticket, 'pool:ticket_updated');
      return;
    case 'ticket_created':
      emitPoolRow(ticket, 'pool:ticket_created');
      return;
    case 'claimed':
    case 'reassigned':
    case 'reopened':
    case 'released':
    case 'resolved':
    case 'closed': {
      const poolEvent = {
        claimed: 'pool:ticket_claimed', reassigned: 'pool:ticket_claimed', reopened: ticket.status === 'open' ? 'pool:ticket_released' : 'pool:ticket_claimed',
        released: 'pool:ticket_released', resolved: 'pool:ticket_closed', closed: 'pool:ticket_closed',
      }[event];
      emitPoolRow(ticket, poolEvent);
      if (ticket.status) io.to(supportRoom(rid)).emit('support:ticket_updated', { ticket: ownerView(ticket) });
      admin.to(adminTicketRoom(tid)).emit('support:ticket_updated', {
        ticketId: tid, status: ticket.status, claimedBy: ticket.claimedBy ? String(ticket.claimedBy) : null, claimedByName: ticket.claimedByName || null,
      });
      if ((event === 'released' || event === 'reassigned') && previousAdminId) {
        // Revoke through the room: the old claimant stops hearing this thread now.
        admin.in(adminUserRoom(previousAdminId)).socketsLeave(adminTicketRoom(tid));
      }
      if (event === 'reassigned' && ticket.claimedBy) {
        admin.to(adminUserRoom(String(ticket.claimedBy))).emit('support:assigned_to_you', { row: poolRow(ticket) });
      }
      return;
    }
    case 'stale':
      emitPoolRow(ticket, 'pool:ticket_stale');
      return;
    default:
  }
}

/** Synchronous and non-throwing: a bad emit must never reach the service. */
export function supportNotifier(event, payload) {
  try { dispatch(event, payload); } catch (err) { console.error('[support.socket] notify failed:', err.message); }
}

export function attachSupportSocket(io) {
  setNotifier(supportNotifier);
  const nsp = io.of('/admin');
  nsp.use(async (socket, next) => {
    const token = parseCookie(socket.handshake.headers?.cookie, AUTH_COOKIE);
    if (!token) return next(new Error('unauthorized'));
    let p;
    try { p = verifyToken(token); } catch { return next(new Error('unauthorized')); }
    if (!ADMIN_ROLES.has(p?.role)) return next(new Error('forbidden'));
    if (p.role !== 'root' && !(p.permissions || []).includes('support_chat')) return next(new Error('forbidden'));
    // Same live check as the REST gate: a deactivated admin's still-valid cookie opens nothing.
    try { if (!(await isActiveAdmin(p.id))) return next(new Error('unauthorized')); } catch { return next(new Error('unauthorized')); }
    socket.data.adminId = String(p.id);
    socket.data.adminName = p.displayName || p.email || String(p.id);
    socket.data.adminRole = p.role;
    next();
  });
  nsp.on('connection', (socket) => {
    socket.join(ADMIN_POOL_ROOM);
    socket.join(adminUserRoom(socket.data.adminId));
    socket.on('support:watch', async (arg, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const ticketId = arg?.ticketId;
        if (!/^[a-f\d]{24}$/i.test(String(ticketId))) return reply({ ok: false, error: 'bad id' });
        const t = await SupportTicket.findById(ticketId).select('claimedBy').lean();
        if (!t) return reply({ ok: false, error: 'not found' });
        const mine = t.claimedBy && String(t.claimedBy) === socket.data.adminId;
        if (!mine && socket.data.adminRole !== 'root') return reply({ ok: false, error: 'claim first' });
        socket.join(adminTicketRoom(ticketId));
        // A release/reassign may have landed between the check and the join —
        // the eviction would have missed this socket. Re-read and back out.
        if (socket.data.adminRole !== 'root') {
          const again = await SupportTicket.findById(ticketId).select('claimedBy').lean();
          if (!again?.claimedBy || String(again.claimedBy) !== socket.data.adminId) {
            socket.leave(adminTicketRoom(ticketId));
            return reply({ ok: false, error: 'claim first' });
          }
        }
        reply({ ok: true });
      } catch (err) {
        reply({ ok: false, error: err.message });
      }
    });
    socket.on('support:unwatch', (arg) => {
      const id = arg?.ticketId;
      if (/^[a-f\d]{24}$/i.test(String(id))) socket.leave(adminTicketRoom(id));
    });
  });
}
