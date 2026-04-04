import SupportTicket from '../models/SupportTicket.js';

/** POST /restaurants/:restaurantId/support/tickets */
export async function createTicket(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { category, subject, description, screenshots, priority } = req.body;

    if (!category || !subject?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Category, subject, and description are required' });
    }

    const ticket = await SupportTicket.create({
      restaurantId,
      raisedBy: req.user.id,
      raisedByName: req.user.displayName || req.user.email || 'Owner',
      category,
      subject: String(subject).trim().slice(0, 150),
      description: String(description).trim().slice(0, 2000),
      screenshots: Array.isArray(screenshots) ? screenshots.slice(0, 3) : [],
      priority: priority === 'urgent' ? 'urgent' : 'normal',
    });

    res.status(201).json(ticket);
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/:restaurantId/support/tickets */
export async function listTickets(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { status } = req.query;

    const filter = { restaurantId };
    if (status) filter.status = status;

    const tickets = await SupportTicket.find(filter)
      .sort({ updatedAt: -1 })
      .select('subject category status priority createdAt updatedAt assignedToName satisfaction')
      .lean();

    const enriched = tickets.map((t) => ({
      ...t,
      hasUnread: t.status === 'awaiting_reply' || t.status === 'in_progress',
    }));

    res.json(enriched);
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/:restaurantId/support/tickets/:ticketId */
export async function getTicket(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const ticket = await SupportTicket.findOne({ _id: ticketId, restaurantId })
      .select('-internalNotes')
      .lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    res.json(ticket);
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/:restaurantId/support/tickets/:ticketId/reply */
export async function replyToTicket(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const { body, attachments } = req.body;

    if (!body?.trim()) return res.status(400).json({ error: 'Message body is required' });

    const message = {
      sender: 'owner',
      senderName: req.user.displayName || req.user.email || 'Owner',
      body: String(body).trim().slice(0, 2000),
      attachments: Array.isArray(attachments) ? attachments.slice(0, 3) : [],
      timestamp: new Date(),
    };

    const ticket = await SupportTicket.findOneAndUpdate(
      { _id: ticketId, restaurantId },
      { $push: { messages: message }, $set: { updatedAt: new Date() } },
      { new: true }
    ).select('-internalNotes').lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

    if (ticket.status === 'awaiting_reply') {
      await SupportTicket.updateOne({ _id: ticketId }, { $set: { status: 'open' } });
      ticket.status = 'open';
    }

    res.json(ticket);
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/:restaurantId/support/tickets/:ticketId/satisfaction */
export async function submitSatisfaction(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const { rating, comment } = req.body;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be 1-5' });
    }

    const ticket = await SupportTicket.findOneAndUpdate(
      { _id: ticketId, restaurantId, status: { $in: ['resolved', 'closed'] } },
      {
        $set: {
          satisfaction: {
            rating: Number(rating),
            comment: comment ? String(comment).trim().slice(0, 500) : undefined,
          },
        },
      },
      { new: true }
    ).select('-internalNotes').lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found or not resolved' });
    res.json(ticket);
  } catch (err) {
    next(err);
  }
}
