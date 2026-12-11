import Restaurant from '../models/Restaurant.js';

/**
 * Purchase orders ship DARK (spec §5.3), enabled per outlet: 9 Teas and K-Town,
 * not the market-buying outlets. Mount AFTER requireInventoryV2. That middleware
 * has already done the tenant check, so this one does not repeat it.
 */
export async function requirePurchasingV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.purchasingV2').lean();
    if (r?.flags?.purchasingV2 === true) return next();
    return res.status(403).json({ error: 'Purchase orders are not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requirePurchasingV2;
