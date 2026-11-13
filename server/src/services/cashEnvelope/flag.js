import Restaurant from '../../models/Restaurant.js';

/**
 * True when the outlet has the cash envelope switched on AND the extended daily
 * report (flags.dailyReportBankOut) that produces the float-kept close the
 * envelope's additions are derived from. Without the latter there is no
 * retained-float figure to sum (see envelope.service.js's `isEnabled`), so the
 * envelope must not be reachable with only `flags.cashEnvelope` set.
 */
export async function isCashEnvelope(restaurantId) {
  if (!restaurantId) return false;
  const r = await Restaurant.findById(restaurantId).select('flags.cashEnvelope flags.dailyReportBankOut').lean();
  return r?.flags?.cashEnvelope === true && r?.flags?.dailyReportBankOut === true;
}

/** 404 (not 403) when off, so a disabled outlet looks exactly like a missing route. */
export async function requireCashEnvelope(req, res, next) {
  try {
    if (await isCashEnvelope(req.params.restaurantId)) return next();
    return res.status(404).json({ error: 'Not found' });
  } catch (err) { return next(err); }
}
