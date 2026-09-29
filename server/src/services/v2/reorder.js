import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Supplier from '../../models/Supplier.js';
import PurchaseOrderV2, { OPEN_STATUSES } from '../../models/v2/PurchaseOrder.js';
import { averageDailyConsumption } from './usage.js';

const ceil3 = (n) => Math.ceil(Math.round(n * 1e6) / 1e3) / 1000; // float-noise-safe ceil to 3 dp
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Part B spec §4.2, verbatim:
 *   projected at lead time = stock − (average daily usage × leadTimeDays)
 *   suggest when           = projected < par
 *   suggested quantity     = round up to whole purchase units, to reach par + one lead time of cover
 *
 * "Reach" is measured on arrival. Stock cannot go below empty while you wait
 * (sales stop, or waste is logged), so a negative projection counts as 0 on
 * arrival, not as a debt the order has to repay.
 */
export function suggestQuantity({ stock, par, avgDaily, leadTimeDays, packSize }) {
  const p = Number(par) || 0;
  if (!(p > 0)) return null;
  const use = Math.max(0, Number(avgDaily) || 0);
  const lead = Math.max(0, Number(leadTimeDays) || 0);
  const projected = round3((Number(stock) || 0) - use * lead);
  if (projected >= p) return null;

  const need = p + use * lead - Math.max(0, projected);
  const size = Number(packSize) > 0 ? Number(packSize) : null;
  if (size) {
    const packs = Math.max(1, Math.ceil(round3(need / size)));
    return { qty: round3(packs * size), packs, projected };
  }
  return { qty: ceil3(need), packs: null, projected };
}

/**
 * What is still coming on this outlet's open POs, per ingredient, in stock
 * units: Σ max(0, orderedQty − receivedQty) over draft|sent|partial. A draft
 * counts too — suggesting stock a draft already covers is how the owner ends
 * up with two drafts for the same thing.
 */
export async function onOrderByIngredient(restaurantId) {
  const pos = await PurchaseOrderV2.find({ restaurantId, status: { $in: OPEN_STATUSES } }).select('lines.ingredientId lines.orderedQty lines.receivedQty').lean();
  const out = new Map();
  for (const po of pos) {
    for (const l of po.lines || []) {
      const left = Math.max(0, (Number(l.orderedQty) || 0) - (Number(l.receivedQty) || 0));
      if (!left) continue;
      const key = String(l.ingredientId);
      out.set(key, round3((out.get(key) || 0) + left));
    }
  }
  return out;
}

export async function buildSuggestions(restaurantId, { now = new Date() } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [ingredients, usage, suppliers, onOrder] = await Promise.all([
    Ingredient.find({ restaurantId: rid, isActive: true, kind: { $ne: 'made' }, par: { $gt: 0 } })
      .select('name unit stock par cost packSize purchaseUnit supplierId')
      .lean(),
    averageDailyConsumption(rid, { now }),
    Supplier.find({ restaurantId: rid, isActive: { $ne: false } }).select('name phone email leadTimeDays').lean(),
    onOrderByIngredient(rid),
  ]);
  const supplierById = new Map(suppliers.map((s) => [String(s._id), s]));

  const groups = new Map();
  for (const ing of ingredients) {
    const sup = ing.supplierId ? supplierById.get(String(ing.supplierId)) : null;
    const lead = sup ? Number(sup.leadTimeDays ?? 1) : 1;
    const avgDaily = usage.get(String(ing._id)) || 0;
    const coming = onOrder.get(String(ing._id)) || 0;
    const s = suggestQuantity({ stock: (Number(ing.stock) || 0) + coming, par: ing.par, avgDaily, leadTimeDays: lead, packSize: ing.packSize });
    if (!s) continue;

    const key = sup ? String(sup._id) : 'none';
    if (!groups.has(key)) {
      groups.set(key, {
        supplierId: sup ? String(sup._id) : null,
        supplierName: sup?.name ?? null,
        phone: sup?.phone || null,
        email: sup?.email || null,
        leadTimeDays: lead,
        sendable: !!sup,
        lines: [],
      });
    }
    groups.get(key).lines.push({
      ingredientId: String(ing._id),
      name: ing.name,
      unit: ing.unit,
      purchaseUnit: ing.purchaseUnit || null,
      packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : null,
      stock: round3(ing.stock),
      onOrder: coming,
      par: round3(ing.par),
      avgDaily: round3(avgDaily),
      projected: s.projected,
      qty: s.qty,
      packs: s.packs,
      unitCost: Number(ing.cost) || 0,
    });
  }

  const out = [...groups.values()];
  for (const g of out) g.lines.sort((a, b) => a.name.localeCompare(b.name));
  out.sort((a, b) => (a.supplierId === null) - (b.supplierId === null)
    || String(a.supplierName).localeCompare(String(b.supplierName)));
  return { groups: out };
}
