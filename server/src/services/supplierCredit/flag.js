import Restaurant from '../../models/Restaurant.js';

/** True when the outlet has supplier credit switched on (flags.supplierCredit). */
export async function isSupplierCredit(restaurantId) {
  if (!restaurantId) return false;
  const r = await Restaurant.findById(restaurantId).select('flags.supplierCredit').lean();
  return r?.flags?.supplierCredit === true;
}

/** 404 (not 403) when off, so a disabled outlet looks exactly like a missing route. */
export async function requireSupplierCredit(req, res, next) {
  try {
    if (await isSupplierCredit(req.params.restaurantId)) return next();
    return res.status(404).json({ error: 'Not found' });
  } catch (err) { return next(err); }
}
