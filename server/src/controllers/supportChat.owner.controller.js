import * as svc from '../services/supportChat.service.js';
import mongoose from 'mongoose';
import { ownerView } from '../sockets/support.socket.js';

// Owner side of support chat. Writes never emit from here: the service notifies
// the `support:${rid}` room, so a second device of the same outlet hears it too.

const DEFAULT_HOURS = '09:00-21:00 Asia/Kolkata';

export function isWithinSupportHours(now = new Date(), spec = process.env.SUPPORT_HOURS || DEFAULT_HOURS) {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})\s+(\S+)$/.exec(String(spec).trim());
  if (!m) return { open: true, label: '' };
  const [, sh, sm, eh, em, tz] = m;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const min = Number(parts.find((p) => p.type === 'minute').value);
  const cur = h * 60 + min;
  const open = cur >= Number(sh) * 60 + Number(sm) && cur < Number(eh) * 60 + Number(em);
  return { open, label: `${sh}:${sm}–${eh}:${em}` };
}

const userOf = (req) => ({ id: req.user.id, name: req.user.displayName || req.user.name || req.user.email || 'Owner', role: req.user.role });

/**
 * Defence in depth behind the route's `requireOutletMatch`: the controller is
 * also callable without the router in front of it. A user with no outlet (a
 * group owner) never matches.
 */
function handler(fn) {
  return async (req, res, next) => {
    if (req.user?.restaurantId == null || String(req.user.restaurantId) !== String(req.params.restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof svc.SupportChatError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
      next(err);
    }
  };
}

export const getChat = handler(async (req, res) => {
  const ticket = await svc.getActiveChat(req.params.restaurantId);
  const messages = ticket ? await svc.listMessages({ ticketId: ticket._id }) : [];
  res.json({ ticket: ticket ? ownerView(ticket) : null, messages: messages.map(svc.ownerMessageView), supportHours: isWithinSupportHours() });
});

export const postMessage = handler(async (req, res) => {
  const { body, attachments, clientMsgId, context } = req.body || {};
  const r = await svc.ownerSend({ restaurantId: req.params.restaurantId, user: userOf(req), body, attachments, clientMsgId, context });
  res.status(201).json({ ticket: ownerView(r.ticket), message: svc.ownerMessageView(r.message), created: r.created });
});

export const getMessages = handler(async (req, res) => {
  const ticket = await svc.getActiveChat(req.params.restaurantId);
  if (!ticket) return res.json({ messages: [] });
  const { before } = req.query;
  if (before != null && !mongoose.Types.ObjectId.isValid(String(before))) return res.status(400).json({ error: 'Invalid before' });
  const rows = await svc.listMessages({ ticketId: ticket._id, before });
  res.json({ messages: rows.map(svc.ownerMessageView) });
});

export const markRead = handler(async (req, res) => {
  const ticket = await svc.getActiveChat(req.params.restaurantId);
  if (ticket) await svc.markOwnerRead({ restaurantId: req.params.restaurantId, ticketId: ticket._id });
  res.status(204).end();
});

/** Rate a finished chat. Not plan-gated, like the rest of the chat surface. */
export const postSatisfaction = handler(async (req, res) => {
  const { ticketId, rating, comment } = req.body || {};
  const t = await svc.submitSatisfaction({ restaurantId: req.params.restaurantId, ticketId, rating, comment });
  res.json({ ticket: ownerView(t) });
});
