import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import Supplier from '../models/Supplier.js';
import Recipe from '../models/Recipe.js';
import Preparation from '../models/Preparation.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import WasteLog from '../models/WasteLog.js';
import StockLog from '../models/StockLog.js';
import MenuItem from '../models/MenuItem.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

// ---------- Ingredients ----------

export async function listIngredients(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.active !== undefined) filter.isActive = req.query.active === 'true';
    const items = await Ingredient.find(filter).sort({ name: 1 }).populate('supplierId', 'name').lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function createIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, unit, currentStock, minimumStock, costPerUnit, category, supplierId, expiryDate } = req.body;
    if (!name || !unit) return res.status(400).json({ error: 'Name and unit are required' });
    let expiry = null;
    if (expiryDate != null && expiryDate !== '') {
      const d = new Date(expiryDate);
      if (!Number.isNaN(d.getTime())) expiry = d;
    }
    const item = await Ingredient.create({
      restaurantId, name, unit,
      currentStock: Number(currentStock) || 0,
      minimumStock: Number(minimumStock) || 0,
      costPerUnit: Number(costPerUnit) || 0,
      expiryDate: expiry,
      category: category || 'Other',
      supplierId: supplierId || undefined,
    });
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
}

export async function updateIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const allowed = ['name', 'unit', 'currentStock', 'minimumStock', 'costPerUnit', 'category', 'supplierId', 'isActive', 'expiryDate'];
    const update = {};
    const unset = {};
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      if (key === 'supplierId' && (req.body.supplierId === '' || req.body.supplierId === null)) {
        unset.supplierId = '';
        continue;
      }
      if (key === 'expiryDate') {
        const v = req.body.expiryDate;
        if (v === '' || v === null) {
          update.expiryDate = null;
        } else {
          const d = new Date(v);
          update.expiryDate = Number.isNaN(d.getTime()) ? null : d;
        }
        continue;
      }
      update[key] = req.body[key];
    }
    const ops = {};
    if (Object.keys(update).length) ops.$set = update;
    if (Object.keys(unset).length) ops.$unset = unset;
    if (Object.keys(ops).length === 0) {
      const existing = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId });
      if (!existing) return res.status(404).json({ error: 'Ingredient not found' });
      return res.json(existing);
    }
    const item = await Ingredient.findOneAndUpdate(
      { _id: req.params.ingredientId, restaurantId },
      ops,
      { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Ingredient not found' });
    res.json(item);
  } catch (err) {
    next(err);
  }
}

export async function deleteIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await Ingredient.findOneAndDelete({ _id: req.params.ingredientId, restaurantId });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Suppliers ----------

export async function listSuppliers(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query.active !== undefined) filter.isActive = req.query.active === 'true';
    const items = await Supplier.find(filter).sort({ name: 1 }).lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function createSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, contactName, phone, email, paymentTerms, leadTimeDays, notes } = req.body;
    if (!name) return res.status(400).json({ error: 'Supplier name is required' });
    const item = await Supplier.create({
      restaurantId, name, contactName, phone, email, paymentTerms,
      leadTimeDays: Number(leadTimeDays) || 1,
      notes,
    });
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
}

export async function updateSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const allowed = ['name', 'contactName', 'phone', 'email', 'items', 'paymentTerms', 'leadTimeDays', 'notes', 'isActive'];
    const update = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    const item = await Supplier.findOneAndUpdate(
      { _id: req.params.supplierId, restaurantId },
      { $set: update },
      { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Supplier not found' });
    res.json(item);
  } catch (err) {
    next(err);
  }
}

export async function deleteSupplier(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await Supplier.findOneAndDelete({ _id: req.params.supplierId, restaurantId });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Recipes ----------

export async function listRecipes(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const recipes = await Recipe.find({ restaurantId })
      .populate('menuItemId', 'name category price')
      .populate('ingredients.ingredientId', 'name unit costPerUnit')
      .lean();
    res.json(recipes);
  } catch (err) {
    next(err);
  }
}

export async function upsertRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { menuItemId, ingredients, yield: recipeYield } = req.body;
    if (!menuItemId) return res.status(400).json({ error: 'menuItemId is required' });

    const menuItem = await MenuItem.findOne({ _id: menuItemId, restaurantId });
    if (!menuItem) return res.status(404).json({ error: 'Menu item not found' });

    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
    }));

    let calculatedCost = 0;
    if (recipeIngredients.length > 0) {
      const ids = recipeIngredients.map((i) => i.ingredientId);
      const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
      const costMap = {};
      for (const doc of ingDocs) {
        costMap[doc._id.toString()] = doc.costPerUnit || 0;
      }
      for (const ri of recipeIngredients) {
        calculatedCost += (costMap[ri.ingredientId.toString()] || 0) * ri.quantity;
      }
    }

    const yieldVal = Number(recipeYield) || 1;
    calculatedCost = calculatedCost / yieldVal;

    const recipe = await Recipe.findOneAndUpdate(
      { restaurantId, menuItemId },
      {
        $set: {
          ingredients: recipeIngredients,
          yield: yieldVal,
          calculatedCost,
          lastCostCalculatedAt: new Date(),
        },
      },
      { new: true, upsert: true }
    );

    res.json(recipe);
  } catch (err) {
    next(err);
  }
}

export async function updateRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { recipeId } = req.params;
    const { ingredients, yield: recipeYield } = req.body;

    const recipe = await Recipe.findOne({ _id: recipeId, restaurantId });
    if (!recipe) return res.status(404).json({ error: 'Recipe not found' });

    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
    }));

    let calculatedCost = 0;
    if (recipeIngredients.length > 0) {
      const ids = recipeIngredients.map((i) => i.ingredientId);
      const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
      const costMap = {};
      for (const doc of ingDocs) {
        costMap[doc._id.toString()] = doc.costPerUnit || 0;
      }
      for (const ri of recipeIngredients) {
        calculatedCost += (costMap[ri.ingredientId.toString()] || 0) * ri.quantity;
      }
    }

    const yieldVal = Number(recipeYield) || 1;
    calculatedCost = calculatedCost / yieldVal;

    recipe.ingredients = recipeIngredients;
    recipe.yield = yieldVal;
    recipe.calculatedCost = calculatedCost;
    recipe.lastCostCalculatedAt = new Date();
    await recipe.save();

    const updated = await Recipe.findById(recipe._id)
      .populate('menuItemId', 'name category price')
      .populate('ingredients.ingredientId', 'name unit')
      .lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

export async function getRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const recipe = await Recipe.findOne({ _id: req.params.recipeId, restaurantId })
      .populate('menuItemId', 'name category price')
      .populate('ingredients.ingredientId', 'name unit costPerUnit')
      .lean();
    if (!recipe) return res.status(404).json({ error: 'Recipe not found' });
    res.json(recipe);
  } catch (err) {
    next(err);
  }
}

export async function deleteRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await Recipe.findOneAndDelete({ _id: req.params.recipeId, restaurantId });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Preparations (add-ons: chutneys, sauces; optional charge) ----------

async function computePreparationCost(restaurantId, ingredients, yieldVal) {
  let calculatedCost = 0;
  if (ingredients?.length) {
    const ids = ingredients.map((i) => i.ingredientId);
    const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
    const costMap = {};
    for (const doc of ingDocs) {
      costMap[doc._id.toString()] = doc.costPerUnit || 0;
    }
    for (const ri of ingredients) {
      calculatedCost += (costMap[ri.ingredientId.toString()] || 0) * ri.quantity;
    }
  }
  const y = Number(yieldVal) || 1;
  return calculatedCost / y;
}

export async function listPreparations(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query.active !== 'false') filter.isActive = true;
    const items = await Preparation.find(filter).sort({ name: 1 }).lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function createPreparation(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, ingredients, yield: prepYield, price, category } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
    }));
    const yieldVal = Number(prepYield) || 1;
    const calculatedCost = await computePreparationCost(restaurantId, recipeIngredients, yieldVal);
    const prep = await Preparation.create({
      restaurantId,
      name: name.trim(),
      ingredients: recipeIngredients,
      yield: yieldVal,
      price: Number(price) || 0,
      category: category ? String(category).trim().slice(0, 80) : undefined,
      calculatedCost,
      lastCostCalculatedAt: new Date(),
    });
    const populated = await Preparation.findById(prep._id)
      .populate('ingredients.ingredientId', 'name unit')
      .lean();
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
}

export async function updatePreparation(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { preparationId } = req.params;
    const { name, ingredients, yield: prepYield, price, category, isActive } = req.body;

    const prep = await Preparation.findOne({ _id: preparationId, restaurantId });
    if (!prep) return res.status(404).json({ error: 'Preparation not found' });

    if (name != null) prep.name = String(name).trim();
    if (ingredients != null) {
      prep.ingredients = ingredients.map((i) => ({
        ingredientId: i.ingredientId,
        quantity: Number(i.quantity) || 0,
        unit: i.unit || undefined,
      }));
    }
    if (prepYield != null) prep.yield = Number(prepYield) || 1;
    if (price != null) prep.price = Number(price) || 0;
    if (category !== undefined) prep.category = category ? String(category).trim().slice(0, 80) : undefined;
    if (isActive !== undefined) prep.isActive = Boolean(isActive);

    prep.calculatedCost = await computePreparationCost(restaurantId, prep.ingredients, prep.yield);
    prep.lastCostCalculatedAt = new Date();
    await prep.save();

    const updated = await Preparation.findById(prep._id)
      .populate('ingredients.ingredientId', 'name unit')
      .lean();
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

export async function deletePreparation(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const prep = await Preparation.findOneAndUpdate(
      { _id: req.params.preparationId, restaurantId },
      { $set: { isActive: false } },
      { new: true }
    );
    if (!prep) return res.status(404).json({ error: 'Preparation not found' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Purchase Orders ----------

export async function listPurchaseOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter = { restaurantId };
    if (req.query.status) filter.status = req.query.status;

    const [orders, total] = await Promise.all([
      PurchaseOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
        .populate('supplierId', 'name phone').lean(),
      PurchaseOrder.countDocuments(filter),
    ]);

    res.json({ orders, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
}

export async function createPurchaseOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { supplierId, items, notes, expectedDeliveryAt } = req.body;
    if (!items || items.length === 0) return res.status(400).json({ error: 'PO must have at least one item' });

    const poItems = items.map((i) => ({
      ingredientId: i.ingredientId,
      ingredientName: i.ingredientName || '',
      orderedQty: Number(i.orderedQty) || 0,
      unitCost: Number(i.unitCost) || 0,
    }));

    const totalAmount = poItems.reduce((sum, i) => sum + i.orderedQty * i.unitCost, 0);

    const po = await PurchaseOrder.create({
      restaurantId,
      supplierId: supplierId || undefined,
      items: poItems,
      totalAmount,
      notes,
      expectedDeliveryAt: expectedDeliveryAt ? new Date(expectedDeliveryAt) : undefined,
    });

    res.status(201).json(po);
  } catch (err) {
    next(err);
  }
}

export async function receivePurchaseOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await PurchaseOrder.findOne({ _id: req.params.poId, restaurantId });
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status === 'received' || po.status === 'cancelled') {
      return res.status(400).json({ error: `PO is already ${po.status}` });
    }

    const receivedItems = req.body.items || [];
    let allReceived = true;
    for (const ri of receivedItems) {
      const poItem = po.items.find((p) => p.ingredientId.toString() === ri.ingredientId);
      if (poItem) {
        poItem.receivedQty = Number(ri.receivedQty) || 0;
        if (poItem.receivedQty < poItem.orderedQty) allReceived = false;

        await Ingredient.findOneAndUpdate(
          { _id: ri.ingredientId, restaurantId },
          { $inc: { currentStock: poItem.receivedQty }, $set: { costPerUnit: poItem.unitCost || undefined } }
        );
      }
    }

    po.status = allReceived ? 'received' : 'partial';
    po.receivedAt = new Date();
    po.totalAmount = po.items.reduce((sum, i) => sum + (i.receivedQty || i.orderedQty) * i.unitCost, 0);
    await po.save();

    const stockLogs = [];
    for (const ri of receivedItems) {
      const poItem = po.items.find((p) => p.ingredientId.toString() === ri.ingredientId);
      if (!poItem || !poItem.receivedQty) continue;
      const ing = await Ingredient.findOne({ _id: ri.ingredientId, restaurantId }).lean();
      stockLogs.push({
        restaurantId,
        ingredientId: ri.ingredientId,
        type: 'purchase',
        quantity: poItem.receivedQty,
        unit: ing?.unit,
        referenceType: 'purchase_order',
        referenceId: po._id,
        performedBy: req.user?.id,
      });
    }
    if (stockLogs.length) await StockLog.insertMany(stockLogs);

    res.json(po);
  } catch (err) {
    next(err);
  }
}

export async function updatePOStatus(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { status } = req.body;
    const allowed = ['sent', 'cancelled'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    const update = { status };
    if (status === 'sent') update.sentAt = new Date();

    const po = await PurchaseOrder.findOneAndUpdate(
      { _id: req.params.poId, restaurantId },
      { $set: update },
      { new: true }
    );
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    res.json(po);
  } catch (err) {
    next(err);
  }
}

// ---------- Waste Logs ----------

export async function listWasteLogs(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter = { restaurantId };
    if (req.query.reason) filter.reason = req.query.reason;

    const [logs, total] = await Promise.all([
      WasteLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
        .populate('ingredientId', 'name unit').lean(),
      WasteLog.countDocuments(filter),
    ]);

    res.json({ logs, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
}

export async function createWasteLog(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { ingredientId, quantity, reason, notes } = req.body;
    if (!ingredientId || !quantity) return res.status(400).json({ error: 'ingredientId and quantity are required' });

    const ingredient = await Ingredient.findOne({ _id: ingredientId, restaurantId });
    if (!ingredient) return res.status(404).json({ error: 'Ingredient not found' });

    ingredient.currentStock = Math.max(0, ingredient.currentStock - Number(quantity));
    await ingredient.save();

    const log = await WasteLog.create({
      restaurantId,
      ingredientId,
      ingredientName: ingredient.name,
      quantity: Number(quantity),
      unit: ingredient.unit,
      reason: reason || 'other',
      loggedBy: req.user.id,
      loggedByName: req.user.name || req.user.email,
      notes,
    });

    await StockLog.create({
      restaurantId,
      ingredientId,
      type: 'waste',
      quantity: -Math.abs(Number(quantity)),
      unit: ingredient.unit,
      referenceType: 'waste_log',
      referenceId: log._id,
      performedBy: req.user.id,
      note: reason || undefined,
    });

    res.status(201).json(log);
  } catch (err) {
    next(err);
  }
}

function parseStockReportPeriod(period, dateStr) {
  const p = period === 'monthly' || period === 'yearly' ? period : 'daily';
  const raw = dateStr && String(dateStr).trim() ? String(dateStr).trim() : new Date().toISOString().slice(0, 10);
  if (p === 'daily') {
    const start = new Date(`${raw.slice(0, 10)}T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    return { start, end };
  }
  if (p === 'monthly') {
    const [y, m] = raw.split('-').map(Number);
    const start = new Date(Date.UTC(y || new Date().getUTCFullYear(), (m || 1) - 1, 1));
    const end = new Date(Date.UTC(y || new Date().getUTCFullYear(), m || 1, 1));
    return { start, end };
  }
  const y = parseInt(raw.slice(0, 4), 10) || new Date().getUTCFullYear();
  const start = new Date(Date.UTC(y, 0, 1));
  const end = new Date(Date.UTC(y + 1, 0, 1));
  return { start, end };
}

export async function stockReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const period = req.query.period || 'daily';
    const { start, end } = parseStockReportPeriod(period, req.query.date);

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const ingredients = await Ingredient.find({ restaurantId, isActive: true }).sort({ name: 1 }).lean();

    const [openingAgg, periodAgg] = await Promise.all([
      StockLog.aggregate([
        { $match: { restaurantId: rid, createdAt: { $lt: start } } },
        { $group: { _id: '$ingredientId', total: { $sum: '$quantity' } } },
      ]),
      StockLog.aggregate([
        { $match: { restaurantId: rid, createdAt: { $gte: start, $lt: end } } },
        { $group: { _id: { ingredientId: '$ingredientId', type: '$type' }, total: { $sum: '$quantity' } } },
      ]),
    ]);

    const openingMap = Object.fromEntries(openingAgg.map((x) => [x._id.toString(), x.total || 0]));

    const typeByIng = {};
    for (const row of periodAgg) {
      const id = row._id.ingredientId.toString();
      if (!typeByIng[id]) typeByIng[id] = {};
      typeByIng[id][row._id.type] = (typeByIng[id][row._id.type] || 0) + (row.total || 0);
    }

    const rows = ingredients.map((ing) => {
      const id = ing._id.toString();
      const opening = openingMap[id] ?? 0;
      const t = typeByIng[id] || {};
      const purchased = t.purchase || 0;
      const consumed = -(t.consumption || 0);
      const wasted = -(t.waste || 0);
      const produced = -(t.production || 0);
      const adjusted = t.adjustment || 0;
      const periodDelta = purchased + (t.consumption || 0) + (t.waste || 0) + (t.production || 0) + adjusted;
      const closing = opening + periodDelta;
      return {
        ingredientId: ing._id,
        name: ing.name,
        unit: ing.unit,
        opening: Math.round(opening * 1000) / 1000,
        purchased: Math.round(purchased * 1000) / 1000,
        consumed: Math.round(consumed * 1000) / 1000,
        wasted: Math.round(wasted * 1000) / 1000,
        produced: Math.round(produced * 1000) / 1000,
        adjusted: Math.round(adjusted * 1000) / 1000,
        closing: Math.round(closing * 1000) / 1000,
        currentStock: ing.currentStock,
      };
    });

    res.json({ period, start, end, rows });
  } catch (err) {
    next(err);
  }
}

export async function stockTake(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items array required' });
    }

    const results = [];
    const logs = [];
    for (const row of items) {
      const { ingredientId, actualStock } = row;
      if (!ingredientId || actualStock === undefined || actualStock === null) continue;
      const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId });
      if (!ing) continue;
      const expected = Number(ing.currentStock) || 0;
      const actual = Number(actualStock);
      const delta = actual - expected;
      if (Math.abs(delta) < 1e-9) {
        results.push({ ingredientId, name: ing.name, expected, actual, delta: 0, adjusted: false });
        continue;
      }
      ing.currentStock = actual;
      await ing.save();
      logs.push({
        restaurantId,
        ingredientId,
        type: 'adjustment',
        quantity: delta,
        unit: ing.unit,
        referenceType: 'stock_take',
        performedBy: req.user?.id,
      });
      results.push({ ingredientId, name: ing.name, expected, actual, delta, adjusted: true });
    }
    if (logs.length) await StockLog.insertMany(logs);
    res.json({ results });
  } catch (err) {
    next(err);
  }
}

// ---------- Stock dashboard summary ----------

export async function stockDashboard(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const ingredients = await Ingredient.find({ restaurantId, isActive: true }).lean();

    const lowStock = ingredients.filter((i) => i.currentStock <= i.minimumStock && i.minimumStock > 0);
    const totalValue = ingredients.reduce((sum, i) => sum + i.currentStock * i.costPerUnit, 0);

    res.json({
      totalIngredients: ingredients.length,
      lowStockCount: lowStock.length,
      lowStockItems: lowStock.map((i) => ({ _id: i._id, name: i.name, currentStock: i.currentStock, minimumStock: i.minimumStock, unit: i.unit })),
      totalStockValue: Math.round(totalValue * 100) / 100,
    });
  } catch (err) {
    next(err);
  }
}
