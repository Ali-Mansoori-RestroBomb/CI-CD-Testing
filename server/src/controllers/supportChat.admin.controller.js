import mongoose from 'mongoose';
import SupportTicket from '../models/SupportTicket.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import AuditLog from '../models/AuditLog.js';
import * as svc from '../services/supportChat.service.js';
import { poolRow, listOnlineAdmins } from '../sockets/support.socket.js';

// Admin side of support chat. Reads of a conversation are claimant-or-root:
// everyone else with `support_chat` sees the pool summary only (poolRow strips
// subject/preview once a ticket is claimed). Writes go through the service, which
// re-checks the claim atomically; the loadForAdmin check here is for the reads.

const adminOf = (req) => ({ id: String(req.user.id), name: req.user.displayName || req.user.email || 'Admin', role: req.user.role });

function fail(res, next, err) {
  if (err instanceof svc.SupportChatError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  return next(err);
}

async function loadForAdmin(req) {
  const t = await SupportTicket.findById(req.params.id).populate('restaurantId', 'name slug plan.tier segment');
  if (!t) throw new svc.SupportChatError(404, 'Ticket not found');
  svc.assertClaimantOrRoot(t, adminOf(req));
  return t;
}

// Rows are populated with the restaurant name in the same query (one extra
// lookup per request, not per row) and shaped by the same poolRow the socket uses.
export async function getPool(req, res, next) {
  try {
    const me = new mongoose.Types.ObjectId(String(req.user.id));
    const [open, claimed, online] = await Promise.all([
      SupportTicket.find({ status: 'open' }).sort({ createdAt: 1 }).limit(200).populate('restaurantId', 'name').lean(),
      SupportTicket.find({ status: 'claimed', claimedBy: { $ne: me } }).sort({ claimedAt: -1 }).limit(200).populate('restaurantId', 'name').lean(),
      // Presence is a nicety: a socket-layer failure must not take the pool down.
      Promise.resolve().then(() => listOnlineAdmins()).catch((err) => { console.error('[supportChat] online admins lookup failed:', err.message); return []; }),
    ]);
    res.json({ open: open.map((t) => poolRow(t)), claimedByOthers: claimed.map((t) => poolRow(t)), online });
  } catch (err) { fail(res, next, err); }
}

export async function getMine(req, res, next) {
  try {
    const tickets = await SupportTicket.find({ claimedBy: new mongoose.Types.ObjectId(String(req.user.id)), status: { $in: ['claimed', 'resolved'] } })
      .sort({ adminUnread: -1, lastMessageAt: -1 }).limit(200).populate('restaurantId', 'name').lean();
    res.json({
      tickets: tickets.map((t) => ({
        ...poolRow(t), subject: t.subject, lastMessagePreview: t.lastMessagePreview, adminUnread: t.adminUnread, lastMessageAt: t.lastMessageAt,
      })),
    });
  } catch (err) { fail(res, next, err); }
}

// Mutations return a fresh, named row: the service hands back unpopulated tickets.
async function rowOf(ticket) {
  const r = await Restaurant.findById(ticket.restaurantId).select('name').lean();
  return poolRow(ticket.toObject ? ticket.toObject() : ticket, r?.name);
}

export async function claimTicket(req, res, next) {
  try {
    const t = await svc.claim({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.claimed', 'support', 'ticket', t._id, null);
    res.json({ ticket: await rowOf(t) });
  } catch (err) { fail(res, next, err); }
}

export async function releaseTicket(req, res, next) {
  try {
    const t = await svc.release({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.released', 'support', 'ticket', t._id, null);
    res.json({ ticket: await rowOf(t) });
  } catch (err) { fail(res, next, err); }
}

export async function reassignTicket(req, res, next) {
  try {
    const { ticket, previousAdminId } = await svc.reassign({ ticketId: req.params.id, admin: adminOf(req), toAdminId: req.body?.adminId });
    await req.audit('support.reassigned', 'support', 'ticket', ticket._id, null, { before: { claimedBy: previousAdminId }, after: { claimedBy: String(ticket.claimedBy) } });
    res.json({ ticket: await rowOf(ticket) });
  } catch (err) { fail(res, next, err); }
}

export async function resolveTicket(req, res, next) {
  try {
    const t = await svc.resolve({ ticketId: req.params.id, admin: adminOf(req) });
    await req.audit('support.resolved', 'support', 'ticket', t._id, null);
    res.json({ ticket: await rowOf(t) });
  } catch (err) { fail(res, next, err); }
}

export async function getThread(req, res, next) {
  try {
    const { before } = req.query;
    if (before != null && !mongoose.Types.ObjectId.isValid(String(before))) return res.status(400).json({ error: 'Invalid before' });
    const t = await loadForAdmin(req);
    const messages = await svc.listMessages({ ticketId: t._id, before, includeAdminOnly: true });
    const ticket = t.toObject();
    res.json({
      ticket: {
        ...poolRow(ticket), subject: ticket.subject, restaurant: ticket.restaurantId, raisedByName: ticket.raisedByName,
        raisedByRole: ticket.raisedByRole, internalNotes: ticket.internalNotes, adminUnread: ticket.adminUnread,
        firstResponseAt: ticket.firstResponseAt, resolvedAt: ticket.resolvedAt,
      },
      messages,
    });
  } catch (err) { fail(res, next, err); }
}

export async function postAdminMessage(req, res, next) {
  try {
    const { body, attachments, clientMsgId } = req.body || {};
    const r = await svc.adminSend({ ticketId: req.params.id, admin: adminOf(req), body, attachments, clientMsgId });
    res.status(201).json({ message: r.message });
  } catch (err) { fail(res, next, err); }
}

export async function markRead(req, res, next) {
  try {
    await svc.markAdminRead({ ticketId: req.params.id, admin: adminOf(req) });
    res.status(204).end();
  } catch (err) { fail(res, next, err); }
}

export async function getContact(req, res, next) {
  try {
    const t = await loadForAdmin(req);
    if (t.status === 'closed') return res.status(403).json({ error: 'This conversation is closed' });
    const rid = t.restaurantId?._id || t.restaurantId;
    const r = await Restaurant.findById(rid).select('name owner.name owner.phone owner.email').lean();
    let raiser = null;
    if (t.raisedByRole === 'manager' && mongoose.isValidObjectId(t.raisedBy)) {
      raiser = await Staff.findOne({ _id: t.raisedBy, restaurantId: rid }).select('name phone').lean();
    }
    // Written directly, not through req.audit: that helper swallows write errors,
    // which would hand out the contact with no record. Here a failed audit is a 500
    // and nothing is revealed. Field NAMES only; never the values.
    await AuditLog.create({
      adminId: req.user.id,
      adminName: req.user.displayName || req.user.email || String(req.user.id),
      role: req.user.role,
      action: 'support.contact_revealed',
      category: 'support',
      targetType: 'ticket',
      targetId: t._id,
      targetLabel: r?.name || null,
      details: { before: null, after: { restaurantId: String(rid), fields: ['ownerPhone', 'ownerEmail', ...(raiser ? ['raiserPhone'] : [])] } },
      ip: req.ip || '',
      userAgent: req.headers['user-agent'] || '',
    });
    res.set('Cache-Control', 'no-store');
    res.json({
      ownerName: r?.owner?.name || null,
      ownerPhone: r?.owner?.phone || null,
      ownerEmail: r?.owner?.email || null,
      raiserName: raiser?.name || null,
      raiserPhone: raiser?.phone || null,
    });
  } catch (err) { fail(res, next, err); }
}

const CATEGORIES = ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other', 'uncategorised'];

export async function patchTicket(req, res, next) {
  try {
    const t = await loadForAdmin(req);
    const set = {};
    if (CATEGORIES.includes(req.body?.category)) set.category = req.body.category;
    if (['normal', 'urgent'].includes(req.body?.priority)) set.priority = req.body.priority;
    if (!Object.keys(set).length) return res.status(400).json({ error: 'Nothing to change' });
    const updated = await SupportTicket.findByIdAndUpdate(t._id, { $set: set }, { new: true }).populate('restaurantId', 'name').lean();
    await req.audit('support.updated', 'support', 'ticket', t._id, null, { after: set });
    res.json({ ticket: poolRow(updated) });
  } catch (err) { fail(res, next, err); }
}

// Open to any support_chat admin by design: a non-claimant leaves context here.
// internalNotes is never part of what the owner routes return (ownerView whitelist).
export async function addNote(req, res, next) {
  try {
    const body = String(req.body?.body ?? '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Note body is required' });
    const note = { body, addedBy: req.user.id, addedByName: req.user.displayName || req.user.email || 'Admin', timestamp: new Date() };
    const r = await SupportTicket.updateOne({ _id: req.params.id }, { $push: { internalNotes: note } });
    if (!r.matchedCount) return res.status(404).json({ error: 'Ticket not found' });
    res.status(201).json(note);
  } catch (err) { fail(res, next, err); }
}

/** Claimant-or-root check before the upload middleware runs. */
export async function assertCanAttach(req, res, next) {
  try { await loadForAdmin(req); next(); } catch (err) { fail(res, next, err); }
}
