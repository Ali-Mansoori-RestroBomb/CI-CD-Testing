import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Supplier from '../../models/Supplier.js';
import PurchaseOrderV2, { createWithNumber, OPEN_STATUSES } from '../../models/v2/PurchaseOrder.js';
import { buildSuggestions } from '../../services/v2/reorder.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

/** Total while nothing has arrived is what was ordered. Once anything has arrived, it is what arrived. */
export function totalOf(lines) {
  const anyReceived = lines.some((l) => (Number(l.receivedQty) || 0) > 0);
  return round2(lines.reduce((s, l) => s + (anyReceived ? Number(l.receivedQty) || 0 : Number(l.orderedQty) || 0) * (Number(l.unitCost) || 0), 0));
}

async function loadOwnedPo(restaurantId, poId) {
  if (!isId(poId)) return null;
  return PurchaseOrderV2.findOne({ _id: poId, restaurantId });
}

/**
 * Validate and snapshot the lines of a draft. Returns { lines } or { error }.
 * Validation happens here, before anything is written, so a bad line never
 * leaves a half-saved draft behind.
 */
async function buildLines(restaurantId, input) {
  if (!Array.isArray(input) || input.length === 0) return { error: 'Add at least one item' };
  const seen = new Set();
  for (const l of input) {
    if (!isId(l?.ingredientId)) return { error: 'Each item needs an ingredient' };
    const key = String(l.ingredientId);
    if (seen.has(key)) return { error: 'An ingredient appears twice. Combine the lines.' };
    seen.add(key);
    const q = Number(l.orderedQty);
    if (!Number.isFinite(q) || q <= 0) return { error: 'Each item needs a quantity above 0' };
    if (l.unitCost !== undefined && l.unitCost !== null) {
      const c = Number(l.unitCost);
      if (!Number.isFinite(c) || c < 0) return { error: 'Price cannot be negative' };
    }
  }
  const ings = await Ingredient.find({ _id: { $in: [...seen] }, restaurantId, isActive: true })
    .select('name unit kind packSize purchaseUnit cost')
    .lean();
  const byId = new Map(ings.map((i) => [String(i._id), i]));
  const lines = [];
  for (const l of input) {
    const ing = byId.get(String(l.ingredientId));
    if (!ing) return { error: 'Ingredient not found' };
    if (ing.kind === 'made') return { error: `${ing.name} is a mix. Make it with Produce; it cannot be ordered.` };
    lines.push({
      ingredientId: ing._id,
      name: ing.name,
      unit: ing.unit,
      purchaseUnit: ing.purchaseUnit || null,
      packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : null,
      orderedQty: round3(l.orderedQty),
      unitCost: l.unitCost === undefined || l.unitCost === null ? Number(ing.cost) || 0 : Number(l.unitCost),
      suggestedQty: Number.isFinite(Number(l.suggestedQty)) && l.suggestedQty !== null ? round3(l.suggestedQty) : null,
    });
  }
  return { lines };
}

async function checkSupplier(restaurantId, supplierId) {
  if (supplierId === undefined || supplierId === null || supplierId === '') return { supplierId: null };
  if (!isId(supplierId)) return { error: 'Supplier not found' };
  const s = await Supplier.findOne({ _id: supplierId, restaurantId }).select('_id').lean();
  return s ? { supplierId: s._id } : { error: 'Supplier not found' };
}

export async function getSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    res.json(await buildSuggestions(restaurantId));
  } catch (err) { next(err); }
}

export async function listOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query?.status === 'open') filter.status = { $in: OPEN_STATUSES };
    else if (req.query?.status) filter.status = String(req.query.status);
    // _id breaks createdAt ties: two POs made in the same millisecond must still list in a stable order.
    const orders = await PurchaseOrderV2.find(filter).sort({ createdAt: -1, _id: -1 }).limit(200).lean();
    res.json({ orders });
  } catch (err) { next(err); }
}

export async function getOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    res.json(po);
  } catch (err) { next(err); }
}

export async function createOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const sup = await checkSupplier(restaurantId, req.body?.supplierId);
    if (sup.error) return bad(res, sup.error);
    const built = await buildLines(restaurantId, req.body?.lines);
    if (built.error) return bad(res, built.error);
    const po = await createWithNumber({
      restaurantId,
      supplierId: sup.supplierId,
      source: req.body?.source === 'suggested' ? 'suggested' : 'manual',
      lines: built.lines,
      totalAmount: totalOf(built.lines),
      notes: req.body?.notes ? String(req.body.notes).slice(0, 1000) : undefined,
      createdBy: req.user?.id,
    });
    res.status(201).json(po);
  } catch (err) { next(err); }
}

export async function updateOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status !== 'draft') return res.status(409).json({ error: 'Only a draft can be edited' });

    const set = {};
    if (req.body?.supplierId !== undefined) {
      const sup = await checkSupplier(restaurantId, req.body.supplierId);
      if (sup.error) return bad(res, sup.error);
      set.supplierId = sup.supplierId;
    }
    if (req.body?.lines !== undefined) {
      const built = await buildLines(restaurantId, req.body.lines);
      if (built.error) return bad(res, built.error);
      set.lines = built.lines;
      set.totalAmount = totalOf(built.lines);
    }
    if (req.body?.notes !== undefined) set.notes = String(req.body.notes || '').slice(0, 1000);

    // Conditional on status so an edit cannot land on an order that was sent while the sheet was open.
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, status: 'draft' }, { $set: set }, { new: true },
    );
    if (!updated) return res.status(409).json({ error: 'Only a draft can be edited' });
    res.json(updated);
  } catch (err) { next(err); }
}

export async function cancelOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: { $in: ['draft', 'sent'] } },
      { $set: { status: 'cancelled' } },
      { new: true },
    );
    if (updated) return res.json(updated);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    if (!exists) return res.status(404).json({ error: 'Purchase order not found' });
    return res.status(409).json({ error: 'Part of this order has arrived. Receive the rest, or mark it received as it is.' });
  } catch (err) { next(err); }
}
