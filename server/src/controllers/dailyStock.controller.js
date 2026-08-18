// server/src/controllers/dailyStock.controller.js
import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import IngredientCategory from '../models/IngredientCategory.js';
import DailyStock from '../models/DailyStock.js';
import StockLog from '../models/StockLog.js';
import { brain } from '../services/brainClient.js';
import { updateIngredientStock, recomputeAvailability } from '../services/stockMutator.service.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';

/**
 * The daily register writes the LEGACY ingredient collection. On a v2 outlet
 * nothing reads it, so a submit here would report success and quietly drift the
 * two systems apart — the failure mode is a stocktake nobody can explain weeks
 * later. Refuse until Slice 4 rebuilds the register on v2.
 *
 * Takes the already-validated restaurantId (post assertRestaurantMatch), same
 * as resetAllStock in menu.controller.js — never the raw req.params value,
 * so an unauthorized caller can't use this to probe another outlet's flag.
 */
async function refuseIfInventoryV2(restaurantId, res) {
  if (!(await isInventoryV2(restaurantId))) return false;
  res.status(409).json({
    error: 'This outlet is on the new inventory. Use All stock — Count it — to record a count.',
  });
  return true;
}

const DEFAULT_CATEGORIES = ['Dairy', 'Produce', 'Dry Goods', 'Beverages', 'Meat', 'Spices', 'Oils', 'Bakery', 'Other'];

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

// ---------- Lazy migration ----------

async function ensureCategories(restaurantId) {
  const existing = await IngredientCategory.countDocuments({ restaurantId });
  if (existing > 0) return;

  const docs = DEFAULT_CATEGORIES.map((name, i) => ({
    restaurantId,
    name,
    sortOrder: i,
    isDefault: true,
  }));
  await IngredientCategory.insertMany(docs, { ordered: false }).catch(() =>
    IngredientCategory.find({ restaurantId })
  );

  const catMap = {};
  const cats = await IngredientCategory.find({ restaurantId }).lean();
  for (const c of cats) catMap[c.name] = c._id;

  const ingredients = await Ingredient.find({ restaurantId, categoryId: null }).lean();
  const bulkOps = ingredients
    .filter((ing) => catMap[ing.category])
    .map((ing) => ({
      updateOne: {
        filter: { _id: ing._id },
        update: { $set: { categoryId: catMap[ing.category] } },
      },
    }));
  if (bulkOps.length > 0) await Ingredient.bulkWrite(bulkOps);
}

// ---------- Category CRUD ----------

export async function listCategories(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await ensureCategories(restaurantId);
    const cats = await IngredientCategory.find({ restaurantId }).sort({ sortOrder: 1, name: 1 }).lean();
    res.json(cats);
  } catch (err) {
    next(err);
  }
}

export async function createCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, sortOrder } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Category name is required' });
    await ensureCategories(restaurantId);
    const cat = await IngredientCategory.create({
      restaurantId,
      name: name.trim(),
      sortOrder: sortOrder ?? 99,
      isDefault: false,
    });
    res.status(201).json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Category already exists' });
    next(err);
  }
}

export async function updateCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const cat = await IngredientCategory.findOne({ _id: req.params.categoryId, restaurantId });
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    if (cat.isDefault && req.body.name) {
      return res.status(400).json({ error: 'Cannot rename default categories' });
    }
    if (req.body.name) cat.name = req.body.name.trim();
    if (req.body.sortOrder !== undefined) cat.sortOrder = req.body.sortOrder;
    await cat.save();
    res.json(cat);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Category already exists' });
    next(err);
  }
}

export async function deleteCategory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const cat = await IngredientCategory.findOne({ _id: req.params.categoryId, restaurantId });
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    if (cat.isDefault) return res.status(400).json({ error: 'Cannot delete default categories' });

    const other = await IngredientCategory.findOne({ restaurantId, name: 'Other', isDefault: true });
    if (other) {
      await Ingredient.updateMany(
        { restaurantId, categoryId: cat._id },
        { $set: { categoryId: other._id, category: 'Other' } }
      );
    }

    await cat.deleteOne();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Daily Stock helpers ----------

function toDateOnly(dateStr) {
  const raw = dateStr && String(dateStr).trim() ? String(dateStr).trim().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return new Date(`${raw}T00:00:00.000Z`);
}

function prevDay(date) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// Yesterday's physically-counted closing, if any — the authoritative start-of-day figure.
async function getYesterdayClosing(restaurantId, ingredientId, date) {
  const yesterday = await DailyStock.findOne({ restaurantId, date: prevDay(date) }).lean();
  if (yesterday) {
    const entry = yesterday.entries.find((e) => e.ingredientId.toString() === ingredientId.toString());
    if (entry && entry.closingStock !== null && entry.closingStock !== undefined) return entry.closingStock;
  }
  return null;
}

// Net stock movement logged during `date` (today). Used only to back out a start-of-day
// opening from the live currentStock (opening = currentStock − todayDelta).
async function calcDayDelta(restaurantId, ingredientId, date) {
  const rid = new mongoose.Types.ObjectId(restaurantId);
  const iid = new mongoose.Types.ObjectId(ingredientId);
  const endOfDay = new Date(date);
  endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);
  const agg = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: iid, createdAt: { $gte: date, $lt: endOfDay } } },
    { $group: { _id: null, total: { $sum: '$quantity' } } },
  ]);
  return agg.length > 0 ? (agg[0].total || 0) : 0;
}

// ---------- Daily Stock CRUD ----------

export async function getDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = toDateOnly(req.params.date);
    await ensureCategories(restaurantId);

    let doc = await DailyStock.findOne({ restaurantId, date });

    // Ingredient.currentStock is the single source of truth. The stock-take's "in stock"
    // (systemExpected) must equal it — NOT a re-sum of the whole StockLog ledger, which
    // drifts from currentStock over time and made this screen disagree with All Stock.
    const ingredients = await Ingredient.find({ restaurantId, isActive: true })
      .select('name unit category categoryId currentStock')
      .lean();
    const ingMap = Object.fromEntries(ingredients.map((i) => [i._id.toString(), i]));

    if (!doc) {
      const entries = [];
      for (const ing of ingredients) {
        const current = round3(ing.currentStock);
        const yClosing = await getYesterdayClosing(restaurantId, ing._id, date);
        const dayDelta = await calcDayDelta(restaurantId, ing._id, date);
        entries.push({
          ingredientId: ing._id,
          // Opening = yesterday's counted close, else back it out of live stock.
          openingStock: yClosing != null ? round3(yClosing) : round3(current - dayDelta),
          systemExpected: current,
        });
      }
      doc = await DailyStock.create({ restaurantId, date, entries });
    } else if (doc.status === 'draft') {
      // Keep a draft register's expected value in step with live currentStock.
      let changed = false;
      for (const entry of doc.entries) {
        const current = round3(ingMap[entry.ingredientId.toString()]?.currentStock);
        if (Math.abs((entry.systemExpected || 0) - current) > 0.001) {
          entry.systemExpected = current;
          changed = true;
        }
      }
      if (changed) await doc.save();
    }
    // Submitted registers keep their stored historical figures untouched.

    const categories = await IngredientCategory.find({ restaurantId }).sort({ sortOrder: 1, name: 1 }).lean();

    const entriesWithDetails = doc.entries.map((e) => {
      const ing = ingMap[e.ingredientId.toString()];
      return {
        ...e.toObject ? e.toObject() : e,
        ingredientName: ing?.name || 'Unknown',
        ingredientUnit: ing?.unit || '',
        categoryId: ing?.categoryId || null,
      };
    });

    res.json({
      _id: doc._id,
      restaurantId: doc.restaurantId,
      date: doc.date,
      status: doc.status,
      submittedBy: doc.submittedBy,
      submittedAt: doc.submittedAt,
      entries: entriesWithDetails,
      categories,
    });
  } catch (err) {
    next(err);
  }
}

export async function patchDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res)) return;
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status === 'submitted') return res.status(400).json({ error: 'Cannot edit a submitted register. Reopen first.' });

    const { entries } = req.body;
    if (!Array.isArray(entries)) return res.status(400).json({ error: 'entries array required' });

    const stockUpdates = [];
    for (const update of entries) {
      const entry = doc.entries.find((e) => e.ingredientId.toString() === update.ingredientId);
      if (!entry) continue;
      if (update.closingStock !== undefined) {
        entry.closingStock = update.closingStock;
        if (update.closingStock !== null) {
          const closingNum = Number(update.closingStock);
          if (Number.isFinite(closingNum)) {
            stockUpdates.push({ ingredientId: entry.ingredientId, set: closingNum });
          }
        }
      }
      if (update.varianceReason !== undefined) {
        entry.varianceReason = update.varianceReason === '' ? null : update.varianceReason;
      }
      if (update.varianceNote !== undefined) entry.varianceNote = update.varianceNote;
    }

    await doc.save();
    if (stockUpdates.length > 0) {
      await updateIngredientStock(restaurantId, stockUpdates, {
        source: 'daily_stock',
        referenceType: 'daily_stock',
        referenceId: doc._id,
        performedBy: req.user?.id,
        note: 'daily register patch',
      });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function submitDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res)) return;
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status === 'submitted') return res.status(400).json({ error: 'Already submitted' });

    const TOLERANCE = 0.01;
    const errors = [];
    for (const entry of doc.entries) {
      if (entry.closingStock === null || entry.closingStock === undefined) {
        errors.push(`Missing closing stock for ingredient ${entry.ingredientId}`);
        continue;
      }
      const variance = entry.closingStock - (entry.systemExpected || 0);
      entry.variance = Math.round(variance * 1000) / 1000;
      if (Math.abs(variance) > TOLERANCE && !entry.varianceReason) {
        errors.push(`Variance reason required for ingredient ${entry.ingredientId}`);
      }
    }
    if (errors.length > 0) return res.status(400).json({ error: 'Validation failed', details: errors });

    const stockUpdates = [];
    let variances = 0;
    for (const entry of doc.entries) {
      if (Math.abs(entry.variance) > TOLERANCE) variances += 1;
      if (entry.closingStock !== null && entry.closingStock !== undefined) {
        const closingNum = Number(entry.closingStock);
        if (Number.isFinite(closingNum)) {
          stockUpdates.push({ ingredientId: entry.ingredientId, set: closingNum });
        }
      }
    }

    if (stockUpdates.length > 0) {
      await updateIngredientStock(restaurantId, stockUpdates, {
        source: 'daily_stock',
        referenceType: 'daily_stock',
        referenceId: doc._id,
        performedBy: req.user.id,
        note: 'daily register submit',
      });
    }

    doc.status = 'submitted';
    doc.submittedBy = req.user.id;
    doc.submittedAt = new Date();
    await doc.save();

    res.json({ success: true, variances });

    // Trigger Brain inventory alert scan (fire-and-forget)
    brain.scanInventory({ restaurant_id: restaurantId }).catch(() => {});
    // Tick the ops checklist's stock-check task for the REGISTER'S OWN date, not
    // today — a late submit of yesterday's register (a common recovery path) must
    // tick yesterday's run, not silently satisfy today's instead. Same slicing
    // toDateOnly (above) applies to the same param; isValidYmd falls back to
    // today if this ever turns out malformed. (fire-and-forget)
    markAutoSatisfied(restaurantId, 'stock_submitted', { date: String(req.params.date || '').slice(0, 10) });
  } catch (err) {
    next(err);
  }
}

export async function reopenDailyStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only owner can reopen a submitted register' });
    }
    if (await refuseIfInventoryV2(restaurantId, res)) return;
    const date = toDateOnly(req.params.date);
    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'Daily stock not found for this date' });
    if (doc.status !== 'submitted') return res.status(400).json({ error: 'Register is not submitted' });

    await StockLog.deleteMany({ referenceType: 'daily_stock', referenceId: doc._id });

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const touchedIngIds = [];
    for (const entry of doc.entries) {
      const iid = new mongoose.Types.ObjectId(entry.ingredientId);
      const agg = await StockLog.aggregate([
        { $match: { restaurantId: rid, ingredientId: iid } },
        { $group: { _id: null, total: { $sum: '$quantity' } } },
      ]);
      const recalculated = agg.length > 0 ? agg[0].total : 0;
      await Ingredient.updateOne({ _id: entry.ingredientId }, { $set: { currentStock: recalculated } });
      touchedIngIds.push(String(entry.ingredientId));
    }

    doc.status = 'draft';
    doc.submittedBy = null;
    doc.submittedAt = null;
    await doc.save();

    if (touchedIngIds.length) {
      recomputeAvailability(restaurantId, touchedIngIds).catch((e) =>
        console.error('[dailyStock.reopen] recompute failed:', e.message),
      );
    }

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
