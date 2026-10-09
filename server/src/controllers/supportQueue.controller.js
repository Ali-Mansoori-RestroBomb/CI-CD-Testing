import Complaint from '../models/Complaint.js';
import SupportTicket from '../models/SupportTicket.js';
import { computeSlaStatus } from '../services/sla.service.js';
import * as svc from '../services/supportChat.service.js';

// Ticket status, claiming and messages are owned by supportChat.service.js; this
// controller only reads them, plus priority/category and internal notes.

const adminOf = (req) => ({ id: String(req.user.id), name: req.user.displayName || req.user.email || 'Admin', role: req.user.role });
const fail = (res, next, err) => (err instanceof svc.SupportChatError ? res.status(err.status).json({ error: err.message, ...(err.extra || {}) }) : next(err));
const legacyMsg = (m) => ({ _id: m._id, sender: m.sender === 'system' ? 'admin' : m.sender, senderName: m.senderName, body: m.body, attachments: (m.attachments || []).map((a) => a.url), timestamp: m.createdAt });

/**
 * True when the conversation is not this admin's to read (root reads everything). A chat
 * belongs to the support chat desk: without `support_chat` it is summary-only here even
 * while unclaimed. A chat stays its claimant's after it resolves or closes; a legacy form
 * ticket is only hidden while claimed.
 */
const hiddenFrom = (t, req) => {
  if (req.user.role === 'root') return false;
  if (t.channel === 'chat' && !(req.user.permissions || []).includes('support_chat')) return true;
  return Boolean((t.channel === 'chat' || t.status === 'claimed') && t.claimedBy && String(t.claimedBy) !== String(req.user.id));
};

/** GET /superadmin/support-queue */
export async function getSupportQueue(req, res, next) {
  try {
    const { status, priority, assignedTo, type: typeFilter } = req.query;

    const complaintFilter = {};
    const ticketFilter = {};

    if (status) {
      if (status === 'open') {
        complaintFilter.status = 'open';
        ticketFilter.status = 'open';
      } else if (status === 'in_progress') {
        complaintFilter.status = 'investigating';
        ticketFilter.status = 'claimed';
      } else if (status === 'escalated_or_awaiting') {
        complaintFilter.status = 'escalated';
        ticketFilter.status = 'claimed';
      } else if (status === 'resolved') {
        complaintFilter.status = 'resolved';
        ticketFilter.status = { $in: ['resolved', 'closed'] };
      }
    } else {
      complaintFilter.status = { $ne: 'resolved' };
      ticketFilter.status = { $in: ['open', 'claimed'] };
    }

    if (priority) {
      complaintFilter.priority = priority;
      ticketFilter.priority = priority;
    }
    if (assignedTo) {
      complaintFilter.assignedTo = assignedTo;
      ticketFilter.assignedTo = assignedTo;
    }

    const [complaints, tickets] = await Promise.all([
      typeFilter === 'ticket' ? [] : Complaint.find(complaintFilter)
        .populate('restaurantId', 'name healthScore warningCount')
        .populate('orderId', 'orderNumber total')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      typeFilter === 'complaint' ? [] : SupportTicket.find(ticketFilter)
        .populate('restaurantId', 'name healthScore warningCount')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const unified = [
      ...complaints.map((c) => ({
        _id: c._id,
        type: 'complaint',
        restaurantId: c.restaurantId?._id || c.restaurantId,
        restaurantName: c.restaurantId?.name || 'Unknown',
        restaurantHealth: c.restaurantId?.healthScore,
        status: c.status,
        priority: c.priority || 'normal',
        assignedTo: c.assignedTo,
        assignedToName: c.assignedToName,
        category: c.category,
        description: c.description,
        createdAt: c.createdAt,
        firstResponseAt: c.firstResponseAt,
        resolvedAt: c.resolvedAt,
        sla: computeSlaStatus({
          type: 'complaint', category: c.category, priority: c.priority || 'normal',
          createdAt: c.createdAt, firstResponseAt: c.firstResponseAt, resolvedAt: c.resolvedAt,
        }),
        complaint: {
          orderId: c.orderId?._id || c.orderId,
          orderNumber: c.orderId?.orderNumber,
          orderTotal: c.orderId?.total,
          photos: c.photos,
          autoFlagged: c.autoFlagged,
          ownerResponse: c.ownerResponse,
        },
      })),
      ...tickets.map((t) => {
        const hide = hiddenFrom(t, req);
        return {
        _id: t._id,
        type: 'ticket',
        restaurantId: t.restaurantId?._id || t.restaurantId,
        restaurantName: t.restaurantId?.name || 'Unknown',
        restaurantHealth: t.restaurantId?.healthScore,
        status: t.status,
        priority: t.priority,
        assignedTo: t.assignedTo,
        assignedToName: t.assignedToName,
        claimedByName: t.claimedByName,
        category: t.category,
        // Another admin's claimed conversation: summary only, no subject/body/preview.
        ...(hide ? {} : { subject: t.subject, description: t.description }),
        createdAt: t.createdAt,
        firstResponseAt: t.firstResponseAt,
        resolvedAt: t.resolvedAt,
        sla: computeSlaStatus({
          type: 'ticket', category: t.category, priority: t.priority,
          createdAt: t.createdAt, firstResponseAt: t.firstResponseAt, resolvedAt: t.resolvedAt,
        }),
        ticket: {
          ...(hide ? {} : { subject: t.subject, screenshots: t.screenshots, raisedByName: t.raisedByName }),
          messageCount: t.messageCount || 0,
          satisfaction: t.satisfaction,
        },
        };
      }),
    ].sort((a, b) => {
      const slaOrder = { red: 0, yellow: 1, green: 2, done: 3 };
      const aWorst = Math.min(slaOrder[a.sla.firstResponse.status] ?? 3, slaOrder[a.sla.resolution.status] ?? 3);
      const bWorst = Math.min(slaOrder[b.sla.firstResponse.status] ?? 3, slaOrder[b.sla.resolution.status] ?? 3);
      if (aWorst !== bWorst) return aWorst - bWorst;
      if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    res.json(unified);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/support-queue/complaints/:id */
export async function getComplaintDetail(req, res, next) {
  try {
    const complaint = await Complaint.findById(req.params.id)
      .populate('restaurantId', 'name healthScore warningCount plan.tier plan.isActive')
      .populate('orderId', 'orderNumber total items createdAt tableToken')
      .lean();

    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const patternCount = await Complaint.countDocuments({
      restaurantId: complaint.restaurantId?._id || complaint.restaurantId,
      category: complaint.category,
      createdAt: { $gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) },
    });

    complaint.sla = computeSlaStatus({
      type: 'complaint', category: complaint.category, priority: complaint.priority || 'normal',
      createdAt: complaint.createdAt, firstResponseAt: complaint.firstResponseAt, resolvedAt: complaint.resolvedAt,
    });
    complaint.patternCount = patternCount;

    res.json(complaint);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/support-queue/tickets/:id */
export async function getTicketDetail(req, res, next) {
  try {
    const ticket = await SupportTicket.findById(req.params.id)
      .populate('restaurantId', 'name healthScore warningCount plan.tier plan.isActive')
      .lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    ticket.sla = computeSlaStatus({
      type: 'ticket', category: ticket.category, priority: ticket.priority,
      createdAt: ticket.createdAt, firstResponseAt: ticket.firstResponseAt, resolvedAt: ticket.resolvedAt,
    });

    if (hiddenFrom(ticket, req)) {
      // Claimed by someone else: summary only — no thread, subject, notes or contact.
      const { _id, restaurantId, channel, status, priority, category, claimedByName, claimedAt, createdAt, messageCount, sla } = ticket;
      return res.json({ _id, restaurantId, channel, status, priority, category, claimedByName, claimedAt, createdAt, messageCount, sla });
    }

    const rows = await svc.listMessages({ ticketId: ticket._id, limit: 100 });
    res.json({ ...ticket, messages: rows.map(legacyMsg) });
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/support-queue/complaints/:id */
export async function updateComplaint(req, res, next) {
  try {
    const { status, priority, assignedTo, assignedToName, resolutionType, resolutionSummary } = req.body;
    const update = {};

    if (status) update.status = status;
    if (priority) update.priority = priority;
    if (assignedTo !== undefined) {
      update.assignedTo = assignedTo || null;
      update.assignedToName = assignedToName || null;
    }
    if (resolutionType) update.resolutionType = resolutionType;
    if (resolutionSummary !== undefined) update.resolutionSummary = String(resolutionSummary).slice(0, 500);

    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (!complaint.firstResponseAt && (status || assignedTo)) {
      update.firstResponseAt = new Date();
    }
    if (status === 'resolved' && !complaint.resolvedAt) {
      update.resolvedAt = new Date();
    }

    const updated = await Complaint.findByIdAndUpdate(req.params.id, { $set: update }, { new: true })
      .populate('restaurantId', 'name')
      .populate('orderId', 'orderNumber')
      .lean();

    await req.audit('complaint.update', 'support', 'complaint', req.params.id, updated.restaurantId?.name, {
      after: update,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/complaints/:id/notes */
export async function addComplaintNote(req, res, next) {
  try {
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const updateOp = { $push: { internalNotes: note } };
    if (!complaint.firstResponseAt) {
      updateOp.$set = { firstResponseAt: new Date() };
    }

    await Complaint.updateOne({ _id: req.params.id }, updateOp);
    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/support-queue/tickets/:id — priority only; status and assignment live in Support Chat */
export async function updateTicket(req, res, next) {
  try {
    const { status, priority, assignedTo } = req.body;

    if (status !== undefined || assignedTo !== undefined) {
      return res.status(409).json({
        error: 'Ticket status and assignment are managed in Support Chat',
        supportChatUrl: `/superadmin/support-chat?ticket=${req.params.id}`,
      });
    }

    const ticket = await SupportTicket.findById(req.params.id).select('_id');
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const update = {};
    if (priority === 'normal' || priority === 'urgent') update.priority = priority;

    const updated = Object.keys(update).length
      ? await SupportTicket.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).populate('restaurantId', 'name').lean()
      : await SupportTicket.findById(req.params.id).populate('restaurantId', 'name').lean();

    if (Object.keys(update).length) {
      await req.audit('ticket.update', 'support', 'ticket', req.params.id, updated.restaurantId?.name, { after: update });
    }

    if (hiddenFrom(updated, req)) {
      const { _id, status: st, priority: pr, claimedByName } = updated;
      return res.json({ _id, status: st, priority: pr, claimedByName });
    }
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/tickets/:id/reply — claims an open ticket, then sends via the chat service */
export async function adminReplyToTicket(req, res, next) {
  try {
    const { body, attachments } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Message body is required' });

    const admin = adminOf(req);
    const t = await SupportTicket.findById(req.params.id).select('status channel').lean();
    if (!t) return res.status(404).json({ error: 'Ticket not found' });
    // Chats are answered from the support chat desk (support_chat permission, claimant-only).
    if (t.channel === 'chat') return res.status(409).json({ error: 'Chat tickets are answered from the support chat desk', supportChatUrl: `/superadmin/support-chat?ticket=${req.params.id}` });
    if (t.status === 'open') await svc.claim({ ticketId: req.params.id, admin });
    const { message } = await svc.adminSend({ ticketId: req.params.id, admin, body, attachments });

    await req.audit('ticket.reply', 'support', 'ticket', req.params.id, null, {
      after: { messagePreview: message.body.slice(0, 80) },
    });

    const ticket = await SupportTicket.findById(req.params.id).select('-internalNotes -messages').lean();
    const rows = await svc.listMessages({ ticketId: req.params.id, limit: 100 });
    res.json({ ...ticket, messages: rows.map(legacyMsg) });
  } catch (err) {
    fail(res, next, err);
  }
}

/** POST /superadmin/support-queue/tickets/:id/notes */
export async function addTicketNote(req, res, next) {
  try {
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const note = {
      body: String(body).trim().slice(0, 2000),
      addedBy: req.user.id,
      addedByName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
    };

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const updateOp = { $push: { internalNotes: note } };
    if (!ticket.firstResponseAt) {
      updateOp.$set = { firstResponseAt: new Date() };
    }

    await SupportTicket.updateOne({ _id: req.params.id }, updateOp);
    res.status(201).json(note);
  } catch (err) {
    next(err);
  }
}
