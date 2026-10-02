import SupportTicket from '../models/SupportTicket.js';
import * as svc from '../services/supportChat.service.js';

// Legacy form-ticket endpoints. URLs and response shapes are unchanged; every
// write goes through supportChat.service.js (the only writer of status/messages).

const userOf = (req) => ({ id: req.user.id, name: req.user.displayName || req.user.email || 'Owner', role: req.user.role });
const fail = (res, next, err) => (err instanceof svc.SupportChatError ? res.status(err.status).json({ error: err.message }) : next(err));

// Owner-facing ticket: never the embedded legacy thread, admin notes, or admin identity.
const OWNER_HIDDEN = '-internalNotes -messages -claimedBy -claimedByRole -claimHistory -assignedTo -adminUnread -staleAlertedAt';

// Legacy message shape, derived from the owner whitelist (ownerMessageView) so
// admin-only rows' fields and admin ids can never reach the owner.
const legacyMsg = (m) => {
  const v = svc.ownerMessageView(m);
  return { _id: v._id, sender: v.sender === 'system' ? 'admin' : v.sender, senderName: v.senderName, body: v.body, attachments: v.attachments.map((a) => a.url), timestamp: v.createdAt };
};

async function ticketWithMessages(restaurantId, ticketId) {
  const ticket = await SupportTicket.findOne({ _id: ticketId, restaurantId }).select(OWNER_HIDDEN).lean();
  if (!ticket) return null;
  const rows = await svc.listMessages({ ticketId, limit: 100 });
  return { ...ticket, messages: rows.map(legacyMsg) };
}

/** POST /restaurants/:restaurantId/support/tickets */
export async function createTicket(req, res, next) {
  try {
    const { category, subject, description, screenshots, priority } = req.body;
    if (!category || !subject?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Category, subject, and description are required' });
    }
    const ticket = await svc.createFormTicket({ restaurantId: req.params.restaurantId, user: userOf(req), category, subject, description, screenshots, priority });
    const { internalNotes, messages, claimedBy, claimedByRole, claimHistory, assignedTo, adminUnread, ...safe } = ticket.toObject ? ticket.toObject() : ticket;
    res.status(201).json(safe);
  } catch (err) {
    fail(res, next, err);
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
      .select('subject category status priority createdAt updatedAt assignedToName satisfaction ownerUnread')
      .lean();

    res.json(tickets.map((t) => ({ ...t, hasUnread: (t.ownerUnread || 0) > 0 })));
  } catch (err) {
    next(err);
  }
}

/** GET /restaurants/:restaurantId/support/tickets/:ticketId */
export async function getTicket(req, res, next) {
  try {
    const { restaurantId, ticketId } = req.params;
    const out = await ticketWithMessages(restaurantId, ticketId);
    if (!out) return res.status(404).json({ error: 'Ticket not found' });
    res.json(out);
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

    await svc.ownerSendToTicket({ restaurantId, ticketId, user: userOf(req), body, attachments });
    res.json(await ticketWithMessages(restaurantId, ticketId));
  } catch (err) {
    fail(res, next, err);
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
    ).select(OWNER_HIDDEN).lean();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found or not resolved' });
    res.json(ticket);
  } catch (err) {
    next(err);
  }
}
