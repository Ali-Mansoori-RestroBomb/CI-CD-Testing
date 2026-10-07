import Restaurant from '../../models/Restaurant.js';

/** True when the outlet has the cash envelope switched on (flags.cashEnvelope). */
export async function isCashEnvelope(restaurantId) {
  if (!restaurantId) return false;
  const r = await Restaurant.findById(restaurantId).select('flags.cashEnvelope').lean();
  return r?.flags?.cashEnvelope === true;
}

/** 404 (not 403) when off, so a disabled outlet looks exactly like a missing route. */
export async function requireCashEnvelope(req, res, next) {
  try {
    if (await isCashEnvelope(req.params.restaurantId)) return next();
    return res.status(404).json({ error: 'Not found' });
  } catch (err) { return next(err); }
}
