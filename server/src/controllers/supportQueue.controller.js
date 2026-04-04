import Complaint from '../models/Complaint.js';
import SupportTicket from '../models/SupportTicket.js';
import { computeSlaStatus } from '../services/sla.service.js';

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
        ticketFilter.status = 'in_progress';
      } else if (status === 'escalated_or_awaiting') {
        complaintFilter.status = 'escalated';
        ticketFilter.status = 'awaiting_reply';
      } else if (status === 'resolved') {
        complaintFilter.status = 'resolved';
        ticketFilter.status = { $in: ['resolved', 'closed'] };
      }
    } else {
      complaintFilter.status = { $ne: 'resolved' };
      ticketFilter.status = { $nin: ['resolved', 'closed'] };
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
      ...tickets.map((t) => ({
        _id: t._id,
        type: 'ticket',
        restaurantId: t.restaurantId?._id || t.restaurantId,
        restaurantName: t.restaurantId?.name || 'Unknown',
        restaurantHealth: t.restaurantId?.healthScore,
        status: t.status,
        priority: t.priority,
        assignedTo: t.assignedTo,
        assignedToName: t.assignedToName,
        category: t.category,
        subject: t.subject,
        description: t.description,
        createdAt: t.createdAt,
        firstResponseAt: t.firstResponseAt,
        resolvedAt: t.resolvedAt,
        sla: computeSlaStatus({
          type: 'ticket', category: t.category, priority: t.priority,
          createdAt: t.createdAt, firstResponseAt: t.firstResponseAt, resolvedAt: t.resolvedAt,
        }),
        ticket: {
          subject: t.subject,
          screenshots: t.screenshots,
          raisedByName: t.raisedByName,
          messageCount: t.messages?.length || 0,
          satisfaction: t.satisfaction,
        },
      })),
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

    res.json(ticket);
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

/** PATCH /superadmin/support-queue/tickets/:id */
export async function updateTicket(req, res, next) {
  try {
    const { status, priority, assignedTo, assignedToName } = req.body;
    const update = {};

    if (status) update.status = status;
    if (priority) update.priority = priority;
    if (assignedTo !== undefined) {
      update.assignedTo = assignedTo || null;
      update.assignedToName = assignedToName || null;
    }

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    if (!ticket.firstResponseAt && (status || assignedTo)) {
      update.firstResponseAt = new Date();
    }
    if (status === 'resolved' && !ticket.resolvedAt) {
      update.resolvedAt = new Date();
    }

    const updated = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: update }, { new: true })
      .populate('restaurantId', 'name')
      .lean();

    await req.audit('ticket.update', 'support', 'ticket', req.params.id, updated.restaurantId?.name, {
      after: update,
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/support-queue/tickets/:id/reply */
export async function adminReplyToTicket(req, res, next) {
  try {
    const { body, attachments } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Message body is required' });

    const message = {
      sender: 'admin',
      senderName: req.user.displayName || req.user.email || 'Admin',
      body: String(body).trim().slice(0, 2000),
      attachments: Array.isArray(attachments) ? attachments.slice(0, 3) : [],
      timestamp: new Date(),
    };

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    const updateOp = {
      $push: { messages: message },
      $set: { status: 'awaiting_reply', updatedAt: new Date() },
    };
    if (!ticket.firstResponseAt) {
      updateOp.$set.firstResponseAt = new Date();
    }

    const updated = await SupportTicket.findByIdAndUpdate(req.params.id, updateOp, { new: true })
      .select('-internalNotes')
      .lean();

    await req.audit('ticket.reply', 'support', 'ticket', req.params.id, null, {
      after: { messagePreview: message.body.slice(0, 80) },
    });

    res.json(updated);
  } catch (err) {
    next(err);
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
