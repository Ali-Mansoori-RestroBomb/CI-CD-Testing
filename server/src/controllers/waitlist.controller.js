import crypto from 'crypto';
import WaitlistEntry from '../models/WaitlistEntry.js';
import Table from '../models/Table.js';
import { sendWhatsApp } from '../services/whatsapp.service.js';
import { emitWaitlistUpdate, emitWaitlistEntryStatus } from '../sockets/order.socket.js';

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
    const entries = await WaitlistEntry.find({ restaurantId, status: 'waiting' })
      .sort({ createdAt: 1 })
      .lean();
    res.json(entries);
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
    const { guestName, partySize, priority, priorityNote } = req.body || {};
    const viewToken = generateViewToken();
    const entry = await WaitlistEntry.create({
      restaurantId,
      guestName: guestName ? String(guestName).trim().slice(0, 200) : undefined,
      partySize: partySize != null ? Math.max(1, Math.min(99, Number(partySize) || 1)) : undefined,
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
        const Restaurant = (await import('../models/Restaurant.js')).default;
        const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
        const msg = `Hi ${entry.guestName || 'there'}! Your table is ready at ${restaurant?.name || 'the restaurant'}. Please head to the entrance.`;
        sendWhatsApp(entry.phone, msg).catch((err) => console.error('Waitlist WhatsApp:', err));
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
