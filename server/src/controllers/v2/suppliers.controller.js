import mongoose from 'mongoose';
import Supplier from '../../models/Supplier.js';
import SupplierItem from '../../models/v2/SupplierItem.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { prefillLine } from '../../services/v2/prefill.js';
import { suggestHsn, gstDefaultsEnabled } from '../../services/v2/gstDefaults.js';
import { GST_RATES, HSN_PURCHASE_RATES, HSN_TABLE_META } from '../../data/hsnPurchaseRates.js';

/**
 * v2 suppliers (spec 2026-10-05 §6.1). Same `Supplier` collection the legacy
 * routes use — fields are additive — but every handler here is tenant-scoped
 * and whitelisted, and lives behind the v2 inventory guards.
 */

const EDITABLE = ['name', 'contactName', 'phone', 'email', 'paymentTerms', 'notes', 'gstin', 'stateCode', 'address'];
const NUMERIC = ['leadTimeDays', 'openingBalance'];

function pick(body = {}) {
  const out = {};
  for (const k of EDITABLE) if (body[k] !== undefined) out[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
  for (const k of NUMERIC) if (body[k] !== undefined && body[k] !== '') out[k] = Number(body[k]);
  if (body.paymentTermsDays !== undefined) {
    out.paymentTermsDays = body.paymentTermsDays === '' || body.paymentTermsDays === null ? null : Number(body.paymentTermsDays);
  }
  if (body.openingBalanceAt !== undefined) out.openingBalanceAt = body.openingBalanceAt ? new Date(body.openingBalanceAt) : null;
  return out;
}

function validationMessage(err) {
  if (err?.name !== 'ValidationError') return null;
  const first = Object.values(err.errors)[0];
  return first?.message || 'Invalid supplier details';
}

const notFound = (res) => res.status(404).json({ error: 'Supplier not found' });
const isId = (id) => mongoose.isValidObjectId(id);

export async function listSuppliers(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const suppliers = await Supplier.find({ restaurantId, isActive: { $ne: false } }).sort({ name: 1 }).lean();
    res.json({ suppliers });
  } catch (err) { next(err); }
}

export async function createSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const fields = pick(req.body);
    if (!fields.name) return res.status(400).json({ error: 'Supplier name is required' });
    if (fields.paymentTermsDays !== undefined && fields.paymentTermsDays !== null
        && !(Number.isInteger(fields.paymentTermsDays) && fields.paymentTermsDays >= 0 && fields.paymentTermsDays <= 365)) {
      return res.status(400).json({ error: 'Payment terms must be whole days from 0 to 365' });
    }
    try {
      const s = await Supplier.create({ ...fields, restaurantId });
      res.status(201).json(s.toObject());
    } catch (err) {
      const msg = validationMessage(err);
      if (msg) return res.status(400).json({ error: msg });
      throw err;
    }
  } catch (err) { next(err); }
}

export async function updateSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const s = await Supplier.findOne({ _id: req.params.supplierId, restaurantId });
    if (!s) return notFound(res);
    const fields = pick(req.body);
    if (fields.name !== undefined && !fields.name) return res.status(400).json({ error: 'Supplier name is required' });
    if (fields.paymentTermsDays !== undefined && fields.paymentTermsDays !== null
        && !(Number.isInteger(fields.paymentTermsDays) && fields.paymentTermsDays >= 0 && fields.paymentTermsDays <= 365)) {
      return res.status(400).json({ error: 'Payment terms must be whole days from 0 to 365' });
    }
    s.set(fields);
    try {
      await s.save();
    } catch (err) {
      const msg = validationMessage(err);
      if (msg) return res.status(400).json({ error: msg });
      throw err;
    }
    res.json(s.toObject());
  } catch (err) { next(err); }
}

export async function deleteSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const r = await Supplier.updateOne({ _id: req.params.supplierId, restaurantId }, { $set: { isActive: false } });
    if (!r.matchedCount) return notFound(res);
    res.json({ ok: true });
  } catch (err) { next(err); }
}

export async function listSupplierItems(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.supplierId)) return notFound(res);
    const exists = await Supplier.exists({ _id: req.params.supplierId, restaurantId });
    if (!exists) return notFound(res);
    const rows = await SupplierItem.find({ restaurantId, supplierId: req.params.supplierId, isActive: true })
      .populate({ path: 'ingredientId', select: 'name unit isActive' })
      .sort({ lastBilledAt: -1, updatedAt: -1 })
      .lean();
    const items = rows
      .filter((r) => r.ingredientId && r.ingredientId.isActive !== false)
      .map((r) => ({
        ...r,
        ingredientId: String(r.ingredientId._id),
        ingredientName: r.ingredientId.name,
        ingredientUnit: r.ingredientId.unit,
      }));
    res.json({ items });
  } catch (err) { next(err); }
}

export async function getPrefill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.query.ingredientId)) return res.status(400).json({ error: 'An ingredient is required' });
    try {
      res.json(await prefillLine({ restaurantId, supplierId: req.query.supplierId, ingredientId: req.query.ingredientId }));
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  } catch (err) { next(err); }
}

export async function gstSuggest(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const enabled = gstDefaultsEnabled();
    res.json({ suggestion: enabled ? suggestHsn(req.query.name, req.query.category) : null, enabled });
  } catch (err) { next(err); }
}

export async function gstRates(req, res, next) {
  try {
    assertRestaurantMatch(req);
    res.json({ rates: GST_RATES, rows: HSN_PURCHASE_RATES, meta: HSN_TABLE_META, enabled: gstDefaultsEnabled() });
  } catch (err) { next(err); }
}
