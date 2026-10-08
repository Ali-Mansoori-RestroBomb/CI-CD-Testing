import Supplier from '../../models/Supplier.js';
import Restaurant from '../../models/Restaurant.js';
import { resolveTaxMode } from './purchaseTax.js';

/** CGST+SGST / IGST / none for a bill from this supplier to this outlet, with reasons to double-check. */
export async function taxModeFor(restaurantId, supplierId) {
  const [restaurant, supplier] = await Promise.all([
    Restaurant.findById(restaurantId).select('gstin stateCode').lean(),
    supplierId ? Supplier.findOne({ _id: supplierId, restaurantId }).select('gstin stateCode').lean() : null,
  ]);
  return resolveTaxMode({
    supplierGstin: supplier?.gstin, supplierStateCode: supplier?.stateCode,
    restaurantGstin: restaurant?.gstin, restaurantStateCode: restaurant?.stateCode,
  });
}
