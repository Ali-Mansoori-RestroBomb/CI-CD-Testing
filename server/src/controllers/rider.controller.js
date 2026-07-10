import Rider from '../models/Rider.js';
import { hashPassword } from '../services/auth.service.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listRiders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { active } = req.query;
    const filter = { restaurantId };
    if (active !== undefined) filter.isActive = active === 'true';
    const riders = await Rider.find(filter).sort({ name: 1 }).lean();
    // Never expose the bcrypt hash to the client; surface a boolean so the UI can
    // show whether Fleet login is enabled for each rider.
    res.json(riders.map(({ passwordHash, ...r }) => ({ ...r, hasPassword: !!passwordHash })));
  } catch (err) {
    next(err);
  }
}

export async function createRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, phone, password } = req.body;
    if (!name || !phone) {
      return res.status(400).json({ error: 'name and phone required' });
    }
    const data = {
      restaurantId,
      name: String(name).trim().slice(0, 100),
      phone: String(phone).trim().slice(0, 20),
    };
    if (password && String(password).trim()) {
      data.passwordHash = await hashPassword(String(password).trim());
    }
    const rider = await Rider.create(data);
    const out = rider.toObject ? rider.toObject() : rider;
    if (out.passwordHash) delete out.passwordHash;
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
}

export async function updateRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { riderId } = req.params;
    const { name, phone, isActive, password } = req.body;
    const update = {};
    if (name !== undefined) update.name = String(name).trim().slice(0, 100);
    if (phone !== undefined) update.phone = String(phone).trim().slice(0, 20);
    if (isActive !== undefined) update.isActive = Boolean(isActive);
    if (password !== undefined && password !== '') {
      update.passwordHash = await hashPassword(String(password));
    }
    const rider = await Rider.findOneAndUpdate(
      { _id: riderId, restaurantId },
      { $set: update },
      { new: true }
    ).lean();
    if (!rider) return res.status(404).json({ error: 'Rider not found' });
    const out = { ...rider };
    if (out.passwordHash) delete out.passwordHash;
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function deleteRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { riderId } = req.params;
    const rider = await Rider.findOneAndDelete({ _id: riderId, restaurantId });
    if (!rider) return res.status(404).json({ error: 'Rider not found' });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
