import PurchaseOrder from '../models/PurchaseOrder.js';
import PurchaseOrderV2 from '../models/v2/PurchaseOrder.js';

/**
 * Received-but-unpaid purchase orders across both models (D10). A cutover
 * month holds both, and migration copied each open legacy PO into v2, so a
 * legacy PO that has a v2 twin is dropped in favour of the twin.
 */
export async function findCreditPOs(restaurantId, { from, to, toInclusive = false, receivedOnly = false }) {
  const receivedAt = { $gte: from, [toInclusive ? '$lte' : '$lt']: to };
  const [legacy, v2] = await Promise.all([
    PurchaseOrder.find({ restaurantId, paymentStatus: 'unpaid', receivedAt, ...(receivedOnly ? { status: 'received' } : {}) })
      .select('supplierId totalAmount receivedAt').populate('supplierId', 'name').lean(),
    PurchaseOrderV2.find({ restaurantId, paymentStatus: 'unpaid', receivedAt,
      status: receivedOnly ? { $in: ['received', 'partial'] } : { $ne: 'cancelled' } })
      .select('supplierId totalAmount receivedAt legacyId').populate('supplierId', 'name').lean(),
  ]);
  // Final review I2: look twins up unfiltered — a twin that was paid or
  // cancelled in v2 is not in `v2` above, yet its legacy PO is still not owed.
  const twins = legacy.length
    ? await PurchaseOrderV2.find({ restaurantId, legacyId: { $in: legacy.map((p) => p._id) } }).select('legacyId').lean()
    : [];
  const twinned = new Set(twins.map((p) => String(p.legacyId)));
  return [...legacy.filter((p) => !twinned.has(String(p._id))), ...v2]
    .sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt));
}
