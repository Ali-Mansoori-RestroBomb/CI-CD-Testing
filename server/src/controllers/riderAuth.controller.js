import Rider from '../models/Rider.js';
import { comparePassword, signToken } from '../services/auth.service.js';
import { setAuthCookie, clearAuthCookie, RIDER_COOKIE } from '../services/cookieAuth.js';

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
    setAuthCookie(res, RIDER_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    res.json({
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

export async function getRiderMe(req, res) {
  const rider = await Rider.findById(req.user.riderId).select('name phone restaurantId').lean();
  if (!rider) {
    return res.status(404).json({ error: 'Rider not found' });
  }
  res.json({
    rider: {
      id: rider._id,
      name: rider.name,
      phone: rider.phone,
      restaurantId: rider.restaurantId,
    },
  });
}

export async function riderLogout(req, res) {
  clearAuthCookie(res, RIDER_COOKIE);
  res.json({ ok: true });
}
