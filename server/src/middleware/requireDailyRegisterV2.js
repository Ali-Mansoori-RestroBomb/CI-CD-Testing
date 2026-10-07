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
 *
 * >>> CUTOVER GATE (whole-slice review, Finding 12) — do not flip this flag
 * >>> to true on ANY outlet until this is closed. <<<
 * `submitRegister` and `reopenRegister` (server/src/controllers/v2/
 * register.controller.js) each claim their own register atomically before
 * touching stock, which closes submit-vs-submit, reopen-vs-reopen, and a
 * submit landing after a reopen's claim has already won. What is still open
 * is the reverse interleaving: a submit that reads the register and computes
 * its variance WHILE a reopen is mid-flight can apply its compensating
 * change on top of stock the reopen has not finished reversing yet.
 * `Ingredient.stock === Σ(StockLog.quantity)` holds throughout —
 * verifyLedgerInvariant cannot see this race — so the result is a wrong
 * number on that day's register, not ledger corruption, but it is real.
 * Closing it needs a transaction or a shared lock spanning both handlers.
 * See the plan's cutover section (docs/superpowers/plans/
 * 2026-08-06-inventory-redesign-slice-4-daily-register.md) for the
 * operational checklist this gate belongs to.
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
