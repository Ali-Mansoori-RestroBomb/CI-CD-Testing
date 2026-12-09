/**
 * Internal routes for the FastAPI brain — write-backs only.
 * Protected by X-Brain-Secret === BRAIN_INTERNAL_SECRET. Prefer localhost-only exposure in production.
 */

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import Restaurant from '../models/Restaurant.js';
import Ingredient from '../models/Ingredient.js';
import { hasPlanFeature } from '../config/plans.js';
import { deleteAICacheByPattern } from '../services/aiCache.service.js';
import { sendPushToStaffByRole } from '../services/push.service.js';
import { recalculateComboSavingsForItem } from '../services/combo.service.js';
import { updateIngredientStock } from '../services/stockMutator.service.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
import { applyStockChange, createIngredient as createIngredientV2 } from '../services/v2/stockLedger.service.js';
import { dishCostMap } from '../services/dishCostMap.js';
import Order from '../models/Order.js';
import { computeTodaySummary } from '../utils/todaySummary.js';
import { LIVE_STATUSES } from '../utils/orderRollup.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';

/**
 * v2 ingredient lookup for the Brain's stock writes. Ids arrive already
 * validated as ObjectId strings by the caller (id/quantity checks run before
 * this), so no CastError risk here. Falls back to `legacyId` so a chat
 * session started against the legacy id (from an older brain snapshot) still
 * resolves on an outlet that has since cut over.
 */
async function findV2Ingredient(restaurantId, id) {
  return (await IngredientV2.findOne({ _id: id, restaurantId }).select('name unit stock').lean())
    || IngredientV2.findOne({ legacyId: id, restaurantId }).select('name unit stock').lean();
}

export function secretsMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function requireBrainInternal(req, res, next) {
  const secret = process.env.BRAIN_INTERNAL_SECRET;
  if (!secret) {
    return res.status(503).json({ error: 'Internal brain API not configured' });
  }
  if (!secretsMatch(req.get('x-brain-secret') || req.get('X-Brain-Secret'), secret)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

export async function patchMenuItemAvailability(req, res, next) {
  try {
    const { restaurantId, itemId } = req.params;
    const { available } = req.body ?? {};
    if (typeof available !== 'boolean') {
      return res.status(400).json({ error: 'available (boolean) required' });
    }
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const setDoc = { isAvailable: available };
    if (available) {
      setDoc.unavailableReason = null;
    }
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { $set: setDoc },
      { new: true, runValidators: true }
    )
      .select('name isAvailable')
      .lean();
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    deleteAICacheByPattern(`menu-intelligence:${restaurantId}`).catch(() => {});
    const io = req.app.get('io');
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('menu:item_updated', {
        menuItemId: itemId,
        isAvailable: item.isAvailable,
      });
    }
    res.json({ name: item.name, available: item.isAvailable });
  } catch (err) {
    next(err);
  }
}

export async function patchMenuItemPrice(req, res, next) {
  try {
    const { restaurantId, itemId } = req.params;
    const priceRaw = req.body?.price;
    const newPrice = Number(priceRaw);
    if (!Number.isFinite(newPrice) || newPrice < 0) {
      return res.status(400).json({ error: 'price (non-negative number) required' });
    }
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const existing = await MenuItem.findOne({ _id: itemId, restaurantId }).select('price name').lean();
    if (!existing) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    const oldPrice = existing.price;
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { $set: { price: newPrice } },
      { new: true, runValidators: true }
    )
      .select('name price')
      .lean();
    recalculateComboSavingsForItem(restaurantId, itemId).catch(() => {});
    deleteAICacheByPattern(`menu-intelligence:${restaurantId}`).catch(() => {});
    const io = req.app.get('io');
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('menu:item_updated', {
        menuItemId: itemId,
        price: item.price,
      });
    }
    res.json({ name: item.name, oldPrice, newPrice: item.price });
  } catch (err) {
    next(err);
  }
}

const ANNOUNCE_MAX = 500;

export async function createAnnouncement(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const textRaw = req.body?.text;
    const text = typeof textRaw === 'string' ? textRaw.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'text required' });
    }
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant id' });
    }
    const safe = text.slice(0, ANNOUNCE_MAX);
    const updated = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $set: { 'settings.customerAnnouncement': safe } },
      { new: true, runValidators: true }
    )
      .select('settings.customerAnnouncement')
      .lean();
    if (!updated) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const io = req.app.get('io');
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('restaurant:announcement', { text: safe });
    }
    res.status(201).json({
      id: `ann_${Date.now()}`,
      text: safe,
    });
  } catch (err) {
    next(err);
  }
}

const DASHBOARD_BASE = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

export async function createAutoOffer(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { offer, duration_minutes } = req.body ?? {};
    if (!offer || typeof offer !== 'object') {
      return res.status(400).json({ error: 'offer object required' });
    }
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant id' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('name plan isSuspended').lean();
    if (!restaurant || restaurant.isSuspended) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (!restaurant.plan?.isActive) {
      return res.status(400).json({ error: 'Plan inactive' });
    }
    if (!hasPlanFeature(restaurant, 'deadHourOffers')) {
      return res.status(403).json({ error: 'deadHourOffers not enabled for this plan' });
    }

    const label = String(offer.label || '').trim().slice(0, 200);
    const type = offer.type === 'fixed' ? 'fixed' : 'percentage';
    let value = Number(offer.value);
    if (!Number.isFinite(value)) {
      return res.status(400).json({ error: 'offer.value required' });
    }
    if (type === 'percentage') {
      value = Math.max(0, Math.min(100, value));
    } else {
      value = Math.max(0, value);
    }

    const rawIds = Array.isArray(offer.item_ids) ? offer.item_ids : [];
    const itemIds = rawIds
      .map((id) => (mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : null))
      .filter(Boolean);
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) {
        return res.status(400).json({ error: 'One or more item_ids are invalid for this restaurant' });
      }
    }

    const duration = Math.min(24 * 60, Math.max(15, Number(duration_minutes) || 90));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + duration * 60 * 1000);
    const code = `RB_DH_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const newOffer = await Offer.create({
      restaurantId,
      label: label || 'Dead hour special',
      type,
      value,
      itemIds: itemIds.length ? itemIds : undefined,
      code,
      startAt: now,
      endAt: expiresAt,
      isActive: true,
      maxUses: 50,
      usageCount: 0,
      autoSource: 'dead_hour',
    });

    try {
      await sendPushToStaffByRole(
        restaurantId,
        ['owner', 'manager'],
        {
          title: 'Dead hour offer is live',
          body: `"${newOffer.label}" — ${duration} min`,
          url: `${DASHBOARD_BASE}/offers`,
          tag: 'dead-hour-offer',
        }
      );
    } catch (_) {
      // non-fatal
    }

    return res.json({ success: true, offer_id: newOffer._id.toString() });
  } catch (err) {
    next(err);
  }
}

export async function createChatOffer(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant id' });
    }
    const { label, offer_type, value: valueRaw, item_ids, duration_minutes, daily_start, daily_end } = req.body ?? {};
    const restaurant = await Restaurant.findById(restaurantId).select('name plan isSuspended').lean();
    if (!restaurant || restaurant.isSuspended) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (!restaurant.plan?.isActive) {
      return res.status(400).json({ error: 'Plan inactive' });
    }
    if (!hasPlanFeature(restaurant, 'deadHourOffers')) {
      return res.status(403).json({ error: 'deadHourOffers not enabled for this plan' });
    }

    const type = offer_type === 'fixed' ? 'fixed' : offer_type === 'percentage' ? 'percentage' : null;
    if (!type) {
      return res.status(400).json({ error: "offer_type must be 'percentage' or 'fixed'" });
    }
    let value = Number(valueRaw);
    if (!Number.isFinite(value) || value <= 0) {
      return res.status(400).json({ error: 'value (positive number) required' });
    }
    if (type === 'percentage') {
      value = Math.min(100, value);
    }

    const itemIds = (Array.isArray(item_ids) ? item_ids : [])
      .filter((id) => mongoose.Types.ObjectId.isValid(String(id)))
      .map((id) => new mongoose.Types.ObjectId(String(id)));
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) {
        return res.status(400).json({ error: 'One or more item_ids invalid' });
      }
    }

    const duration = Math.min(24 * 60, Math.max(15, Number(duration_minutes) || 120));
    const now = new Date();
    const endAt = new Date(now.getTime() + duration * 60 * 1000);
    // daily_start/daily_end arrive as HOURS (e.g. 16 for 4pm); Offer.dailyWindow is minutes-from-midnight.
    const dailyWindow = (Number.isFinite(Number(daily_start)) && Number.isFinite(Number(daily_end)))
      ? { start: Math.round(Number(daily_start) * 60), end: Math.round(Number(daily_end) * 60) }
      : undefined;
    const code = `RB_CHAT_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const newOffer = await Offer.create({
      restaurantId,
      label: String(label || 'Offer').slice(0, 200),
      type,
      value,
      itemIds: itemIds.length ? itemIds : undefined,
      code,
      startAt: now,
      endAt,
      dailyWindow,
      isActive: true,
      maxUses: 200,
      usageCount: 0,
      autoGenerated: true,
    });

    res.json({ success: true, offer_id: newOffer._id.toString(), label: newOffer.label, type, value });
  } catch (err) {
    next(err);
  }
}

export async function addIngredientStock(req, res, next) {
  try {
    const { restaurantId, ingredientId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(ingredientId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const quantity = Number(req.body?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'quantity (positive number) required' });
    }

    if (await isInventoryV2(restaurantId)) {
      const ing = await findV2Ingredient(restaurantId, ingredientId);
      if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
      await applyStockChange(
        restaurantId,
        [{ ingredientId: ing._id, delta: quantity }],
        { type: 'purchase', referenceType: 'manual', note: String(req.body?.note || 'Added via Sling chat').slice(0, 200) }
      );
      const fresh = await IngredientV2.findById(ing._id).select('stock').lean();
      const before = Number(ing.stock) || 0;
      return res.json({ name: ing.name, unit: ing.unit, before, after: Number(fresh?.stock) || 0 });
    }

    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('name unit currentStock').lean();
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
    const before = ing.currentStock || 0;
    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, delta: quantity }],
      { source: 'purchase_order', referenceType: 'manual', note: String(req.body?.note || 'Added via Sling chat').slice(0, 200) }
    );
    res.json({ name: ing.name, unit: ing.unit, before, after: before + quantity });
  } catch (err) {
    next(err);
  }
}

export async function logIngredientWaste(req, res, next) {
  try {
    const { restaurantId, ingredientId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(ingredientId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const quantity = Number(req.body?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'quantity (positive number) required' });
    }

    if (await isInventoryV2(restaurantId)) {
      const ing = await findV2Ingredient(restaurantId, ingredientId);
      if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
      // The v2 ledger deliberately lets waste drive stock below zero (see
      // wasteStock in controllers/v2/stockActions.controller.js) rather than
      // clamp like the legacy mutator — a negative figure is the true signal
      // that a count is overdue, and stockMutator's clamp would require a
      // direct write to Ingredient.stock outside the ledger to replicate.
      await applyStockChange(
        restaurantId,
        [{ ingredientId: ing._id, delta: -quantity }],
        { type: 'waste', referenceType: 'waste_log', reason: 'other', note: String(req.body?.note || 'Waste via Sling chat').slice(0, 200) }
      );
      const fresh = await IngredientV2.findById(ing._id).select('stock').lean();
      const before = Number(ing.stock) || 0;
      return res.json({ name: ing.name, unit: ing.unit, before, after: Number(fresh?.stock) || 0 });
    }

    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('name unit currentStock').lean();
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
    const before = ing.currentStock || 0;
    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, delta: -quantity }],
      { source: 'waste_log', referenceType: 'waste_log', note: String(req.body?.note || 'Waste via Sling chat').slice(0, 200) }
    );
    res.json({ name: ing.name, unit: ing.unit, before, after: before - quantity });
  } catch (err) {
    next(err);
  }
}

/**
 * Menu Doctor's cost source on v2 outlets (S11): `dishCostMap` already
 * dispatches legacy vs v2 and returns a plain `{ menuItemId: cost }` object
 * either way (v2 unwraps `dishCosts`' `{ cost, byVariant, missing }` down to
 * `cost` itself), so there is no Map/object branch to handle here — just
 * round and drop non-positive costs (no recipe, or a recipe that resolved to 0).
 */
export async function getDishCosts(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const map = await dishCostMap(restaurantId);
    const costs = {};
    for (const [id, cost] of Object.entries(map || {})) {
      const n = Number(cost) || 0;
      if (n > 0) costs[String(id)] = Math.round(n * 100) / 100;
    }
    res.json({ costs });
  } catch (err) {
    next(err);
  }
}

export async function createIngredient(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant id' });
    }
    const name = String(req.body?.name || '').trim();
    const unit = String(req.body?.unit || '').trim();
    if (!name || !unit) return res.status(400).json({ error: 'name and unit required' });
    const minimumStock = Math.max(0, Number(req.body?.minimum_stock) || 0);
    const initialStock = Math.max(0, Number(req.body?.initial_stock) || 0);
    // Reject a duplicate (case-insensitive same name for this restaurant).
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (await isInventoryV2(restaurantId)) {
      const existingV2 = await IngredientV2.findOne({
        restaurantId, name: { $regex: `^${escaped}$`, $options: 'i' },
      }).select('_id name unit').lean();
      if (existingV2) {
        return res.status(409).json({ error: 'Ingredient already exists', ingredient_id: String(existingV2._id), name: existingV2.name, unit: existingV2.unit });
      }
      const doc = await createIngredientV2(restaurantId, { name, unit, par: minimumStock, stock: initialStock });
      return res.json({ ingredient_id: String(doc._id), name: doc.name, unit: doc.unit, minimumStock: doc.par, currentStock: doc.stock });
    }

    const existing = await Ingredient.findOne({
      restaurantId, name: { $regex: `^${escaped}$`, $options: 'i' },
    }).select('_id name unit').lean();
    if (existing) {
      return res.status(409).json({ error: 'Ingredient already exists', ingredient_id: String(existing._id), name: existing.name, unit: existing.unit });
    }
    const ing = await Ingredient.create({ restaurantId, name, unit, minimumStock, currentStock: 0 });
    if (initialStock > 0) {
      await updateIngredientStock(
        restaurantId,
        [{ ingredientId: ing._id, delta: initialStock }],
        { source: 'purchase_order', referenceType: 'manual', note: 'Initial stock via Sling chat' }
      );
    }
    res.json({ ingredient_id: String(ing._id), name: ing.name, unit: ing.unit, minimumStock, currentStock: initialStock });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /internal/restaurants/:restaurantId/sales-summary?date=YYYY-MM-DD | preset= | from=&to=
 *
 * #265 Bug 6. "Aaj ka sale kitna hua?" answered with the DASHBOARD's figure,
 * not one the brain works out for itself: the same window (restaurant
 * timezone + business day, resolveWindow) and the same rule for what counts as
 * a sale (a settled bill, computeTodaySummary/settledMatch). The brain used to
 * count only served/delivered orders, so a paid counter bill — which keeps its
 * `received`/`ready` status — was invisible and a cafe's day came back ₹0.
 *
 * `open` is what has been punched in the window and not yet paid, so Chotu can
 * say "₹X aaya, ₹Y abhi baaki" instead of leaving the running tables out
 * silently. A day with no sales is a real 0 with available:true; anything that
 * stops the figure being computed is an error status, never a zero.
 */
export async function getSalesSummary(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.timezone settings.businessDayStart').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const timezone = restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query || {}, timezone, offset);
    if (win.error) return res.status(400).json({ error: win.error });

    const rid = new mongoose.Types.ObjectId(String(restaurantId));
    const [summary, openAgg] = await Promise.all([
      computeTodaySummary(rid, { start: win.start, end: win.end }),
      Order.aggregate([
        {
          $match: {
            restaurantId: rid,
            'internal.isInternal': { $ne: true },
            status: { $in: LIVE_STATUSES },
            'payment.status': { $ne: 'paid' },
            createdAt: { $gte: win.start, $lt: win.end },
          },
        },
        { $group: { _id: null, orders: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
      ]),
    ]);

    res.json({
      available: true,
      timezone,
      fromYmd: win.fromYmd,
      toYmd: win.toYmd,
      mode: win.mode,
      preset: win.preset,
      label: win.label,
      isLive: win.isLive,
      // Settled bills only — the same number as the dashboard's Today card.
      totals: summary.totals,
      byPayment: summary.byPayment,
      byChannel: summary.byChannel,
      open: { orders: openAgg[0]?.orders || 0, amount: openAgg[0]?.amount || 0 },
    });
  } catch (err) {
    next(err);
  }
}
