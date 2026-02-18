import Rider from '../models/Rider.js';
import { comparePassword, signToken } from '../services/auth.service.js';

export async function riderLogin(req, res, next) {
  try {
    const { phone, password, restaurantId: restaurantIdBody } = req.body;
    if (!phone || !password) {
      return res.status(400).json({ error: 'phone and password required' });
    }
    const phoneNorm = String(phone).trim().slice(0, 20);
    const filter = { phone: phoneNorm, isActive: true };
    if (restaurantIdBody) filter.restaurantId = restaurantIdBody;
    const rider = await Rider.findOne(filter).lean();
    if (!rider) {
      return res.status(401).json({ error: 'Invalid phone or password' });
    }
    if (!rider.passwordHash) {
      return res.status(401).json({
        error: 'Login not enabled. Ask your manager to set a password.',
      });
    }
    const match = await comparePassword(password, rider.passwordHash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid phone or password' });
    }
    const token = signToken({
      id: rider._id.toString(),
      riderId: rider._id.toString(),
      restaurantId: rider.restaurantId.toString(),
      role: 'rider',
    });
    res.json({
      token,
      rider: {
        id: rider._id,
        name: rider.name,
        phone: rider.phone,
        restaurantId: rider.restaurantId,
      },
    });
  } catch (err) {
    next(err);
  }
}
