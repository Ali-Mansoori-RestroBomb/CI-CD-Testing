import crypto from 'crypto';
import WaitlistEntry from '../models/WaitlistEntry.js';
import Table from '../models/Table.js';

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
    const { guestName, partySize } = req.body || {};
    const viewToken = generateViewToken();
    const entry = await WaitlistEntry.create({
      restaurantId,
      guestName: guestName ? String(guestName).trim().slice(0, 200) : undefined,
      partySize: partySize != null ? Math.max(1, Math.min(99, Number(partySize) || 1)) : undefined,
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
    const { status, tableId } = req.body || {};
    const update = {};
    if (status === 'seated' || status === 'cancelled') {
      update.status = status;
    }
    if (status === 'seated' && tableId != null) {
      update.tableId = tableId;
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
    }
    res.json(entry);
  } catch (err) {
    next(err);
  }
}
