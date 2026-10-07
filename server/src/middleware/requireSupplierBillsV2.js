import Restaurant from '../models/Restaurant.js';

/** Gate for supplier bills (spec 2026-10-05 §9). Mount after requireInventoryV2. */
export async function requireSupplierBillsV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.supplierBillsV2').lean();
    if (r?.flags?.supplierBillsV2 === true) return next();
    return res.status(403).json({ error: 'Supplier bills are not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requireSupplierBillsV2;
