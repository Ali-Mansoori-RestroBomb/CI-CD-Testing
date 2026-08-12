import Restaurant from '../models/Restaurant.js';

/**
 * The Daily register ships DARK — spec §5.3. Purchase orders, Suppliers and
 * this register are enabled per outlet, because shipping them on for everyone
 * is exactly how a four-screen product grows back into a twelve-tab one. A
 * market-buying outlet will skip a nightly full-register ritual, and a screen
 * they skip is worse than a screen they do not have.
 *
 * Mount AFTER requireInventoryV2 — an outlet cannot have the register without
 * the inventory it counts. requireInventoryV2 has already checked
 * req.user.restaurantId against req.params.restaurantId by the time this
 * runs, so this middleware does not repeat that tenant check before the flag
 * lookup.
 */
export async function requireDailyRegisterV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.dailyRegisterV2').lean();
    if (r?.flags?.dailyRegisterV2 === true) return next();
    return res.status(403).json({ error: 'The daily register is not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requireDailyRegisterV2;
