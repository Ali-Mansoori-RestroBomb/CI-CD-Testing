import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import SupportMessage from '../models/SupportMessage.js';
import Admin from '../models/Admin.js';
import { buildPublicUrlForKey } from './storage.service.js';

// The ONLY writer of SupportTicket.status and SupportMessage rows. Every
// transition keeps `active` in step with `status` — the partial unique index
// "one active chat per restaurant" depends on it.

export const REOPEN_WINDOW_DAYS = 7;
const DAY = 86400000;
const MAX_BODY = 2000;
// A stale sweep looks back this far only: the first run after deploy must not alert on a legacy backlog.
export const STALE_LOOKBACK_MS = DAY;

export class SupportChatError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

let notify = () => {};
/** Task 3 installs the socket notifier; tests install a recorder. */
export function setNotifier(fn) { notify = typeof fn === 'function' ? fn : () => {}; }
function emit(event, payload) {
  try { notify(event, payload); } catch (err) { console.error('[supportChat] notify failed:', err.message); }
}

function cleanBody(body) {
  const b = typeof body === 'string' ? body.trim() : '';
  if (!b) throw new SupportChatError(400, 'Message body is required');
  if (b.length > MAX_BODY) throw new SupportChatError(400, `Message is longer than ${MAX_BODY} characters`);
  return b;
}
// Our own upload endpoints write `support/<prefix>/<uuid>.<ext>` (supportChatUpload.js), so an
// attachment is accepted only as exactly that URL under the caller's prefix. Anything else — a foreign
// host, another outlet's folder, a path trick — is refused, never silently dropped. With no object
// storage configured there is no such URL, so every attachment is refused.
const UPLOAD_NAME_RE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
function cleanAttachments(attachments, prefix) {
  if (!Array.isArray(attachments)) return [];
  const base = buildPublicUrlForKey(`support/${prefix}/`);
  const urls = attachments.map((a) => (typeof a === 'string' ? a : a?.url));
  for (const u of urls) {
    if (typeof u !== 'string' || !base || !u.startsWith(base) || !UPLOAD_NAME_RE.test(u.slice(base.length))) {
      throw new SupportChatError(400, 'Attachment must be an image uploaded through support chat');
    }
  }
  return urls.slice(0, 3).map((url) => ({ url, kind: 'image' }));
}
const preview = (s) => s.slice(0, 120);
const oid = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));

async function load(ticketId) {
  const t = await SupportTicket.findById(ticketId);
  if (!t) throw new SupportChatError(404, 'Ticket not found');
  return t;
}

export function assertClaimantOrRoot(ticket, admin) {
  if (admin.role === 'root') return;
  if (ticket.claimedBy && String(ticket.claimedBy) === String(admin.id)) return;
  throw new SupportChatError(403, 'Claim this ticket first');
}

/**
 * Insert one message and bump the ticket summary. Idempotent on clientMsgId:
 * a duplicate returns the stored row and touches nothing.
 */
async function appendMessage(ticket, { sender, senderId, senderName, body, attachments = [], clientMsgId, visibility = 'all', guard = null }) {
  let message;
  try {
    message = await SupportMessage.create({
      ticketId: ticket._id, restaurantId: ticket.restaurantId, sender, senderId, senderName, body, attachments, visibility,
      ...(clientMsgId ? { clientMsgId: String(clientMsgId).slice(0, 64) } : {}),
    });
  } catch (err) {
    if (err?.code === 11000 && clientMsgId) {
      const existing = await SupportMessage.findOne({ ticketId: ticket._id, clientMsgId: String(clientMsgId).slice(0, 64) }).lean();
      return { message: existing, duplicate: true, ticket };
    }
    throw err;
  }
  if (visibility === 'admin') {
    // Admin-only notes are not part of the conversation summary or unread counts.
    return { message: message.toObject(), duplicate: false, ticket };
  }
  const inc = { messageCount: 1 };
  if (sender === 'owner') inc.adminUnread = 1;
  else inc.ownerUnread = 1; // admin + system messages are news to the owner
  const set = { lastMessageAt: message.createdAt, lastMessageFrom: sender, lastMessagePreview: preview(body) };
  // `guard` makes the write conditional on the ticket still being in the state the
  // caller checked (e.g. still claimed by the sender). If it no longer matches,
  // the inserted row is withdrawn and nothing on the ticket changes.
  const updated = await SupportTicket.findOneAndUpdate({ _id: ticket._id, ...(guard || {}) }, { $inc: inc, $set: set }, { new: true });
  if (!updated) {
    await SupportMessage.deleteOne({ _id: message._id });
    throw new SupportChatError(409, 'Ticket changed, reload');
  }
  return { message: message.toObject(), duplicate: false, ticket: updated };
}

const systemMsg = (ticket, body) => appendMessage(ticket, { sender: 'system', senderId: null, senderName: 'RestroBomb', body });

/**
 * The only shape of a message the restaurant may see — HTTP and socket both go
 * through it. Whitelist, not blacklist: `senderId` is the admin's identity for
 * admin messages (the claimant `ownerView` hides), and ticketId/restaurantId/
 * visibility are internal. The owner's own id adds nothing, so it goes too.
 */
export function ownerMessageView(m) {
  if (!m) return m;
  return {
    _id: String(m._id), sender: m.sender, senderName: m.senderName || null, body: m.body,
    attachments: (m.attachments || []).map((a) => ({ url: a.url, kind: a.kind || 'image' })),
    createdAt: m.createdAt, clientMsgId: m.clientMsgId,
  };
}

export async function getActiveChat(restaurantId) {
  const active = await SupportTicket.findOne({ restaurantId, channel: 'chat', active: true });
  if (active) return active;
  return SupportTicket.findOne({
    restaurantId, channel: 'chat', status: 'resolved',
    resolvedAt: { $gte: new Date(Date.now() - REOPEN_WINDOW_DAYS * DAY) },
  }).sort({ resolvedAt: -1 });
}

async function reopen(ticket) {
  let claimant = null;
  if (ticket.claimedBy) claimant = await Admin.findOne({ _id: ticket.claimedBy, isActive: true }).select('_id').lean();
  const set = claimant
    ? { status: 'claimed', active: true }
    : { status: 'open', active: true, claimedBy: null, claimedByName: null, claimedByRole: null, claimedAt: null, assignedTo: null, assignedToName: null };
  const history = { adminId: ticket.claimedBy, adminName: ticket.claimedByName, action: claimant ? 'reopen' : 'auto_release', at: new Date() };
  try {
    const t = await SupportTicket.findOneAndUpdate(
      { _id: ticket._id, status: 'resolved' },
      { $set: { ...set, resolvedAt: null }, $push: { claimHistory: history } },
      { new: true }
    );
    if (t) emit('reopened', { ticket: t });
    return t || (await load(ticket._id));
  } catch (err) {
    // Another chat became active for this restaurant meanwhile (index). Use that one.
    if (err?.code === 11000) return SupportTicket.findOne({ restaurantId: ticket.restaurantId, channel: 'chat', active: true });
    throw err;
  }
}

export async function ownerSend({ restaurantId, user, body, attachments, clientMsgId, context }) {
  const text = cleanBody(body);
  const files = cleanAttachments(attachments, String(restaurantId));
  let created = false;
  let ticket = await getActiveChat(restaurantId);
  if (ticket && ticket.status === 'resolved') ticket = await reopen(ticket);
  if (!ticket) {
    try {
      ticket = await SupportTicket.create({
        restaurantId, channel: 'chat', raisedBy: String(user.id), raisedByName: user.name,
        raisedByRole: user.role === 'manager' ? 'manager' : 'owner',
        subject: text.slice(0, 80), status: 'open', active: true,
      });
      created = true;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      ticket = await SupportTicket.findOne({ restaurantId, channel: 'chat', active: true });
    }
  }
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: text, attachments: files, clientMsgId });
  if (created && context && typeof context === 'object') {
    const clip = (v) => String(v ?? '').slice(0, 200);
    const note = await appendMessage(r.ticket, {
      sender: 'system', senderId: null, senderName: 'RestroBomb', visibility: 'admin',
      body: `Context — screen: ${clip(context.route)} · app: ${clip(context.appVersion)} · ${clip(context.userAgent)}`,
    });
    emit('message', { ticket: r.ticket, message: note.message });
  }
  if (created) emit('ticket_created', { ticket: r.ticket });
  if (!r.duplicate) emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, message: r.message, created };
}

export async function ownerSendToTicket({ restaurantId, ticketId, user, body, attachments, clientMsgId }) {
  const text = cleanBody(body);
  let ticket = await SupportTicket.findOne({ _id: ticketId, restaurantId });
  if (!ticket) throw new SupportChatError(404, 'Ticket not found');
  if (ticket.status === 'closed') throw new SupportChatError(409, 'This conversation is closed');
  if (ticket.status === 'resolved') ticket = await reopen(ticket);
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: text, attachments: cleanAttachments(attachments, String(restaurantId)), clientMsgId });
  if (!r.duplicate) emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, message: r.message };
}

export async function createFormTicket({ restaurantId, user, category, subject, description, screenshots, priority }) {
  const subj = String(subject ?? '').trim().slice(0, 150);
  const desc = cleanBody(description);
  if (!subj) throw new SupportChatError(400, 'Subject is required');
  // Same rule as chat attachments: only our own upload under this outlet's prefix. The admin
  // queue renders these as images and links, so a foreign URL is never stored.
  const shots = cleanAttachments(screenshots, String(restaurantId)).map((a) => a.url);
  const ticket = await SupportTicket.create({
    restaurantId, channel: 'form', raisedBy: String(user.id), raisedByName: user.name,
    raisedByRole: user.role === 'manager' ? 'manager' : 'owner',
    category: category || 'other', subject: subj, description: desc,
    screenshots: shots,
    priority: priority === 'urgent' ? 'urgent' : 'normal', status: 'open', active: true,
  });
  const r = await appendMessage(ticket, { sender: 'owner', senderId: String(user.id), senderName: user.name, body: desc });
  emit('ticket_created', { ticket: r.ticket });
  return r.ticket;
}

export async function adminSend({ ticketId, admin, body, attachments, clientMsgId }) {
  const text = cleanBody(body);
  const ticket = await load(ticketId);
  if (clientMsgId) {
    // A retry of an already-saved message returns the stored row, whatever the ticket has become since.
    const saved = await SupportMessage.findOne({ ticketId: ticket._id, clientMsgId: String(clientMsgId).slice(0, 64), sender: 'admin', senderId: String(admin.id) }).lean();
    if (saved) return { ticket, message: saved };
  }
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const guard = { status: 'claimed', ...(admin.role === 'root' ? {} : { claimedBy: oid(admin.id) }) };
  const r = await appendMessage(ticket, { guard, sender: 'admin', senderId: String(admin.id), senderName: admin.name, body: text, attachments: cleanAttachments(attachments, `ticket-${ticket._id}`), clientMsgId });
  if (!r.duplicate) {
    if (!ticket.firstResponseAt) await SupportTicket.updateOne({ _id: ticket._id, firstResponseAt: null }, { $set: { firstResponseAt: new Date() } });
    emit('message', { ticket: r.ticket, message: r.message });
  }
  return { ticket: r.ticket, message: r.message };
}

export async function claim({ ticketId, admin }) {
  const now = new Date();
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticketId, status: 'open', claimedBy: null },
    {
      $set: {
        status: 'claimed', active: true, claimedBy: oid(admin.id), claimedByName: admin.name, claimedByRole: admin.role,
        claimedAt: now, assignedTo: oid(admin.id), assignedToName: admin.name,
      },
      $push: { claimHistory: { adminId: oid(admin.id), adminName: admin.name, action: 'claim', by: oid(admin.id), at: now } },
    },
    { new: true }
  );
  if (!t) {
    const cur = await SupportTicket.findById(ticketId).select('status claimedByName').lean();
    if (!cur) throw new SupportChatError(404, 'Ticket not found');
    throw new SupportChatError(409, cur.claimedByName ? `Already claimed by ${cur.claimedByName}` : `Ticket is ${cur.status}`, { claimedByName: cur.claimedByName || null });
  }
  const r = await systemMsg(t, `${admin.name} from RestroBomb joined the chat`);
  emit('claimed', { ticket: r.ticket });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

const UNCLAIM = { claimedBy: null, claimedByName: null, claimedByRole: null, claimedAt: null, assignedTo: null, assignedToName: null };

export async function release({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const previousAdminId = ticket.claimedBy ? String(ticket.claimedBy) : null;
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticket._id, status: 'claimed', ...(admin.role === 'root' ? {} : { claimedBy: oid(admin.id) }) },
    { $set: { status: 'open', active: true, ...UNCLAIM }, $push: { claimHistory: { adminId: ticket.claimedBy, adminName: ticket.claimedByName, action: 'release', by: oid(admin.id), at: new Date() } } },
    { new: true }
  );
  if (!t) throw new SupportChatError(409, 'Ticket changed — refresh');
  const r = await systemMsg(t, 'Your chat is being passed to another teammate — someone will join shortly.');
  emit('released', { ticket: r.ticket, previousAdminId });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

export async function reassign({ ticketId, admin, toAdminId }) {
  if (admin.role !== 'root') throw new SupportChatError(403, 'Only root can reassign');
  const ticket = await load(ticketId);
  if (!['open', 'claimed'].includes(ticket.status)) throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const target = await Admin.findOne({ _id: toAdminId, isActive: true }).select('displayName role permissions').lean();
  if (!target) throw new SupportChatError(400, 'Target admin not found or inactive');
  if (target.role !== 'root' && !(target.permissions || []).includes('support_chat')) throw new SupportChatError(400, 'Target admin cannot handle support chat');
  const previousAdminId = ticket.claimedBy ? String(ticket.claimedBy) : null;
  const now = new Date();
  const t = await SupportTicket.findOneAndUpdate({ _id: ticket._id, status: { $in: ['open', 'claimed'] }, claimedBy: ticket.claimedBy ?? null }, {
    $set: {
      status: 'claimed', active: true, claimedBy: target._id, claimedByName: target.displayName, claimedByRole: target.role,
      claimedAt: now, assignedTo: target._id, assignedToName: target.displayName,
    },
    $push: { claimHistory: { adminId: target._id, adminName: target.displayName, action: 'reassign', by: oid(admin.id), at: now } },
  }, { new: true });
  if (!t) throw new SupportChatError(409, 'Ticket changed, reload');
  const r = await systemMsg(t, `${target.displayName} from RestroBomb joined the chat`);
  emit('reassigned', { ticket: r.ticket, previousAdminId });
  emit('message', { ticket: r.ticket, message: r.message });
  return { ticket: r.ticket, previousAdminId };
}

export async function resolve({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  if (ticket.status !== 'claimed') throw new SupportChatError(409, `Ticket is ${ticket.status}`);
  const t = await SupportTicket.findOneAndUpdate(
    { _id: ticket._id, status: 'claimed', ...(admin.role === 'root' ? {} : { claimedBy: oid(admin.id) }) },
    { $set: { status: 'resolved', active: false, resolvedAt: new Date() } },
    { new: true }
  );
  if (!t) throw new SupportChatError(409, 'Ticket changed — refresh');
  const r = await systemMsg(t, 'Marked as resolved. Reply here within 7 days if you still need help.');
  emit('resolved', { ticket: r.ticket });
  emit('message', { ticket: r.ticket, message: r.message });
  return r.ticket;
}

export async function markOwnerRead({ restaurantId, ticketId }) {
  await SupportTicket.updateOne({ _id: ticketId, restaurantId }, { $set: { ownerUnread: 0 } });
}

export async function markAdminRead({ ticketId, admin }) {
  const ticket = await load(ticketId);
  assertClaimantOrRoot(ticket, admin);
  await SupportTicket.updateOne({ _id: ticket._id }, { $set: { adminUnread: 0 } });
}

export async function listMessages({ ticketId, before, limit = 50, includeAdminOnly = false }) {
  const q = { ticketId };
  if (!includeAdminOnly) q.visibility = { $ne: 'admin' };
  if (before) {
    // The pivot must belong to this ticket: a foreign or unknown id pages nothing.
    const pivot = await SupportMessage.findOne({ _id: before, ticketId }).select('createdAt').lean();
    if (!pivot) return [];
    q.createdAt = { $lt: pivot.createdAt };
  }
  const rows = await SupportMessage.find(q).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 50, 100)).lean();
  return rows.reverse();
}

export async function closeResolvedOlderThan(days = REOPEN_WINDOW_DAYS, now = new Date()) {
  const cutoff = new Date(now.getTime() - days * DAY);
  const due = await SupportTicket.find({ status: 'resolved', resolvedAt: { $lte: cutoff } }).select('_id').lean();
  let closed = 0;
  for (const d of due) {
    // Conditional per ticket: an owner who re-opened it since the find above
    // (status/resolvedAt changed) is not closed, not emitted, not counted.
    const t = await SupportTicket.findOneAndUpdate(
      { _id: d._id, status: 'resolved', resolvedAt: { $lte: cutoff } },
      { $set: { status: 'closed', active: false, closedAt: now } },
      { new: true }
    ).lean();
    if (!t) continue;
    closed += 1;
    emit('closed', { ticket: t });
  }
  return closed;
}

/**
 * Claim open tickets older than `minutes` for a stale alert. The claim is one
 * conditional update per ticket (`staleAlertedAt: null`), so when two sweeps
 * race, exactly one wins each ticket and only winners are returned/emitted.
 * Includes form tickets: any `status: 'open'` row counts as waiting in the pool.
 * Only tickets created within STALE_LOOKBACK_MS are considered.
 */
export async function findStaleOpen(minutes, now = new Date()) {
  const cutoff = new Date(now.getTime() - minutes * 60000);
  const since = new Date(now.getTime() - STALE_LOOKBACK_MS);
  const candidates = await SupportTicket.find({ status: 'open', createdAt: { $gte: since, $lte: cutoff }, staleAlertedAt: null }).select('_id').lean();
  const won = [];
  for (const c of candidates) {
    const t = await SupportTicket.findOneAndUpdate(
      { _id: c._id, status: 'open', createdAt: { $gte: since, $lte: cutoff }, staleAlertedAt: null },
      { $set: { staleAlertedAt: now } },
      { new: true }
    ).lean();
    if (!t) continue;
    won.push(t);
    emit('stale', { ticket: t });
  }
  return won;
}

export async function releaseAllFor(adminId) {
  const tickets = await SupportTicket.find({ claimedBy: adminId, status: 'claimed' }).select('_id').lean();
  let n = 0;
  for (const t of tickets) {
    try { await release({ ticketId: t._id, admin: { id: String(adminId), name: 'system', role: 'root' } }); n += 1; }
    catch (err) { if (err.status !== 409) throw err; }
  }
  return n;
}

/**
 * Owner's 1-5 rating of a finished conversation. Shared by the legacy ticket route
 * and the chat route so the rules cannot drift: same outlet, resolved/closed only.
 * `select` lets each caller project its own owner-safe view.
 */
export async function submitSatisfaction({ restaurantId, ticketId, rating, comment, select = '' }) {
  const n = Number(rating);
  if (!rating || !(n >= 1 && n <= 5)) throw new SupportChatError(400, 'Rating must be 1-5');
  if (!mongoose.Types.ObjectId.isValid(String(ticketId))) throw new SupportChatError(400, 'Invalid ticketId');
  const ticket = await SupportTicket.findOneAndUpdate(
    { _id: ticketId, restaurantId, status: { $in: ['resolved', 'closed'] } },
    { $set: { satisfaction: { rating: n, comment: comment ? String(comment).trim().slice(0, 500) : undefined } } },
    { new: true },
  ).select(select).lean();
  if (!ticket) throw new SupportChatError(404, 'Ticket not found or not resolved');
  return ticket;
}
