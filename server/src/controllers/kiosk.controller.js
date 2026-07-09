import bcrypt from 'bcryptjs';
import Restaurant from '../models/Restaurant.js';

// Never leak the pin hash to the client — replace it with a boolean flag.
const publicKiosk = (k) => {
  const o = k?.toObject ? k.toObject() : { ...k };
  const { exitPinHash, ...rest } = o || {};
  return { ...rest, hasExitPin: !!exitPinHash };
};

export async function getKioskSettings(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ kiosk: publicKiosk(r?.settings?.kiosk || {}) });
  } catch (e) {
    next(e);
  }
}

export async function updateKioskSettings(req, res, next) {
  try {
    const b = req.body || {};
    const set = {};
    for (const k of ['enabled', 'askName', 'askPhone']) {
      if (typeof b[k] === 'boolean') set[`settings.kiosk.${k}`] = b[k];
    }
    if (['counter', 'self', 'both'].includes(b.paymentMode)) {
      set['settings.kiosk.paymentMode'] = b.paymentMode;
    }
    if (b.orderTypes && typeof b.orderTypes === 'object') {
      if (typeof b.orderTypes.dineIn === 'boolean') set['settings.kiosk.orderTypes.dineIn'] = b.orderTypes.dineIn;
      if (typeof b.orderTypes.takeaway === 'boolean') set['settings.kiosk.orderTypes.takeaway'] = b.orderTypes.takeaway;
    }
    if (Number.isFinite(b.autoResetSeconds)) {
      set['settings.kiosk.autoResetSeconds'] = Math.min(120, Math.max(5, b.autoResetSeconds));
    }
    if (typeof b.exitPin === 'string' && /^\d{4}$/.test(b.exitPin)) {
      set['settings.kiosk.exitPinHash'] = bcrypt.hashSync(b.exitPin, 10);
    }
    if (Object.keys(set).length > 0) {
      await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: set });
    }
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ kiosk: publicKiosk(r?.settings?.kiosk || {}) });
  } catch (e) {
    next(e);
  }
}

export async function verifyExitPin(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk.exitPinHash').lean();
    const hash = r?.settings?.kiosk?.exitPinHash;
    const ok = !!hash && typeof req.body?.pin === 'string' && bcrypt.compareSync(req.body.pin, hash);
    res.json({ ok });
  } catch (e) {
    next(e);
  }
}
