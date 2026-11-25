import crypto from 'crypto';
import { isValidPhone } from '../utils/phone.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';
import { sendWhatsApp } from '../services/whatsapp.service.js';
import { computeWaitEstimatesSmart, getSmartAvgDining } from '../services/waitlistEngine.js';
import { emitWaitlistUpdate, emitWaitlistEntryStatus } from '../sockets/order.socket.js';

// Mirrors public.controller.js — the fallbacks used when an outlet has never set
// its own dining duration.
const DEFAULT_AVG_DINING_MINUTES = 45;
const DEFAULT_TURNOVER_BUFFER_MINUTES = 5;

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function list(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [entries, openSessions, tables, restaurant, smartAvgDining] = await Promise.all([
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
      Table.find({ restaurantId, isActive: true }).select('_id tableNumber label capacity tableType floorOrWing').lean(),
      Restaurant.findById(restaurantId)
        .select('settings.avgDiningDurationMinutes settings.turnoverBufferMinutes')
        .lean(),
      getSmartAvgDining(restaurantId),
    ]);

    const settings = restaurant?.settings || {};
    const avgDiningMin = Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES;
    const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;

    // Position and estimate used to exist only inside the heavy `/tables` payload,
    // which is how Table map got its queue. A cafe has no floor plan to fetch, so
    // the standalone Waitlist page reads them from here instead. Staff get the exact
    // minute count — the honest band (utils/waitRange.js) is guest-facing only.
    const withEstimates = computeWaitEstimatesSmart(
      openSessions,
      entries,
      tables || [],
      avgDiningMin,
      turnoverBufferMin,
      smartAvgDining
    );

    res.json(withEstimates);
  } catch (err) {
    next(err);
  }
}

function generateViewToken() {
  return crypto.randomBytes(16).toString('hex');
}

export async function create(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { guestName, partySize, priority, priorityNote, phone } = req.body || {};
    // #322 Bug 6: the waitlist took any string at all — negatives, all-zeros,
    // anything — while `isValidPhone` already guarded every other contact field
    // on the platform (orders, customers). An unreachable number is worse than a
    // blank one: the "your table is ready" WhatsApp silently goes nowhere and
    // the party is left standing. Blank stays allowed; nonsense does not.
    if (phone != null && String(phone).trim() && !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    }
    const viewToken = generateViewToken();
    const entry = await WaitlistEntry.create({
      restaurantId,
      guestName: guestName ? String(guestName).trim().slice(0, 200) : undefined,
      partySize: partySize != null ? Math.max(1, Math.min(99, Number(partySize) || 1)) : undefined,
      // Without this the "your spot is ready" WhatsApp never fires for a party the
      // host added at the counter — only for PWA self-joins, which wrote it already.
      phone: phone ? String(phone).trim().slice(0, 30) : undefined,
      priority: priority != null ? Math.max(0, Math.min(3, Number(priority) || 0)) : undefined,
      priorityNote: priorityNote ? String(priorityNote).trim().slice(0, 200) : undefined,
      status: 'waiting',
      viewToken,
    });
    res.status(201).json({ ...entry.toObject(), viewToken: entry.viewToken });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { entryId } = req.params;
    const { status, tableId, partySize, priority, priorityNote } = req.body || {};
    const update = {};

    if (status === 'seated' || status === 'cancelled') {
      update.status = status;
    }
    if (status === 'seated') {
      update.seatedAt = new Date();
      if (tableId != null) update.tableId = tableId;
    }
    if (status === 'cancelled') {
      update.cancelledAt = new Date();
      update.cancelReason = (req.body && req.body.cancelReason) || 'staff';
    }
    if (tableId != null && status === 'seated') {
      update.tableId = tableId;
    }

    const existing = await WaitlistEntry.findOne({ _id: entryId, restaurantId }).lean();
    if (existing?.status === 'waiting') {
      if (partySize != null) {
        update.partySize = Math.max(1, Math.min(99, Number(partySize) || 1));
      }
      if (priority != null) {
        update.priority = Math.max(0, Math.min(3, Number(priority) || 0));
      }
      if (priorityNote !== undefined) {
        update.priorityNote = priorityNote ? String(priorityNote).slice(0, 200) : undefined;
      }
    }

    const entry = await WaitlistEntry.findOneAndUpdate(
      { _id: entryId, restaurantId },
      { $set: update },
      { new: true }
    );
    if (!entry) {
      return res.status(404).json({ error: 'Waitlist entry not found' });
    }
    if (status === 'seated' && tableId != null) {
      await Table.updateOne(
        { _id: tableId, restaurantId },
        { $set: { orderingEnabled: true } }
      );
      if (entry.phone) {
        const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
        const msg = `Hi ${entry.guestName || 'there'}! Your table is ready at ${restaurant?.name || 'the restaurant'}. Please head to the entrance.`;
        sendWhatsApp(entry.phone, msg).catch((err) => console.error('Waitlist WhatsApp:', err));

        // Seating is the moment a real name + number changed hands, independent
        // of whether an order ever gets punched off it — a party that leaves
        // before ordering, or whose captain clears the pre-fill, must not lose
        // this. No lastOrderAt/lastOrderId here (mirrors createManualOrder's
        // own Customer upsert) — no order happened yet. orderCount/totalSpend
        // ARE set explicitly even though this isn't an order: a pipeline-style
        // upsert (the `[...]` array form, needed for the conditional name fill)
        // skips Mongoose's schema defaults entirely, so a brand-new customer
        // created this way would otherwise come out with orderCount/totalSpend
        // literally undefined instead of the schema's default 0 — fine for the
        // $add a later real order does (it $ifNulls to 0), but wrong for
        // anything that reads the field directly, e.g. a Customers list.
        // Awaited (unlike the WhatsApp send above): a local DB write, not an
        // external API call, so there's no latency reason to fire-and-forget it.
        try {
          const nm = (entry.guestName || '').trim();
          await Customer.findOneAndUpdate(
            { restaurantId, phone: entry.phone },
            [
              {
                $set: {
                  name: { $cond: [{ $in: [{ $ifNull: ['$name', ''] }, ['', null]] }, nm, '$name'] },
                  orderCount: { $ifNull: ['$orderCount', 0] },
                  totalSpend: { $ifNull: ['$totalSpend', 0] },
                  lastSeenAt: update.seatedAt,
                  firstSeenAt: { $ifNull: ['$firstSeenAt', update.seatedAt] },
                },
              },
            ],
            { upsert: true },
          );
        } catch (err) {
          console.error('Waitlist Customer upsert:', err.message);
        }
      }
    }
    const io = req.app.get('io');
    if (io) {
      emitWaitlistUpdate(io, restaurantId, { entryId, status: entry.status });
      emitWaitlistEntryStatus(io, entryId, {
        status: entry.status,
        ...(entry.status === 'seated' && entry.tableId && { tableId: entry.tableId }),
      });
    }
    res.json(entry);
  } catch (err) {
    next(err);
  }
}
