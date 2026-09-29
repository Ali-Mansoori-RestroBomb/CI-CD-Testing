import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import Ingredient from '../models/Ingredient.js';
import Supplier from '../models/Supplier.js';
import Recipe from '../models/Recipe.js';
import Preparation from '../models/Preparation.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import WasteLog from '../models/WasteLog.js';
import StockLog from '../models/StockLog.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { updateIngredientStock } from '../services/stockMutator.service.js';
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';
import { getIO } from '../sockets/io.js';
import { stockLinkMatch } from '../utils/stockLinkMatch.js';
import { computeRecipeCost } from '../utils/recipeCost.js';
import { toBaseQuantity } from '../utils/unitConvert.js';
import { resolveLineQuantity } from '../utils/resolveLineQuantity.js';
import { refuseIfInventoryV2 } from '../services/v2/inventoryFlag.js';
import { staffRoom } from '../sockets/rooms.js';
import { needsRestock } from '../utils/restockStatus.js';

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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const {
      name, unit, currentStock, minimumStock, costPerUnit, category, supplierId, expiryDate,
      kind, isPackaging, purchase, productionRecipe,
    } = req.body;
    if (!name || !unit) return res.status(400).json({ error: 'Name and unit are required' });

    // Validate made-ingredient constraints
    const resolvedKind = kind || 'bought';
    if (resolvedKind === 'made') {
      const components = productionRecipe?.components;
      if (!Array.isArray(components) || components.length === 0) {
        return res.status(400).json({ error: 'productionRecipe.components must be non-empty for kind "made"' });
      }
      const batchYield = Number(productionRecipe?.batchYield);
      if (!batchYield || batchYield <= 0) {
        return res.status(400).json({ error: 'productionRecipe.batchYield must be > 0 for kind "made"' });
      }
    }

    let expiry = null;
    if (expiryDate != null && expiryDate !== '') {
      const d = new Date(expiryDate);
      if (!Number.isNaN(d.getTime())) expiry = d;
    }
    const item = await Ingredient.create({
      restaurantId, name, unit,
      kind: resolvedKind,
      isPackaging: isPackaging ?? false,
      currentStock: Number(currentStock) || 0,
      minimumStock: Number(minimumStock) || 0,
      costPerUnit: Number(costPerUnit) || 0,
      expiryDate: expiry,
      category: category || 'Other',
      supplierId: supplierId || undefined,
      ...(purchase ? { purchase } : {}),
      ...(productionRecipe ? { productionRecipe } : {}),
    });
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
}

export async function updateIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    // currentStock is routed through the central mutator for logging + availability recompute.
    const allowed = ['name', 'unit', 'minimumStock', 'costPerUnit', 'category', 'supplierId', 'isActive', 'expiryDate', 'kind', 'isPackaging', 'purchase', 'productionRecipe'];
    const update = {};
    const unset = {};

    // Validate made-ingredient constraints when kind is being set/updated
    const incomingKind = req.body.kind;
    if (incomingKind === 'made') {
      const components = req.body.productionRecipe?.components;
      if (!Array.isArray(components) || components.length === 0) {
        return res.status(400).json({ error: 'productionRecipe.components must be non-empty for kind "made"' });
      }
      const batchYield = Number(req.body.productionRecipe?.batchYield);
      if (!batchYield || batchYield <= 0) {
        return res.status(400).json({ error: 'productionRecipe.batchYield must be > 0 for kind "made"' });
      }
    }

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

    const hasStockEdit = req.body.currentStock !== undefined && req.body.currentStock !== null && req.body.currentStock !== '';
    const stockVal = hasStockEdit ? Number(req.body.currentStock) : null;

    if (Object.keys(ops).length === 0 && !hasStockEdit) {
      const existing = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId });
      if (!existing) return res.status(404).json({ error: 'Ingredient not found' });
      return res.json(existing);
    }

    let item;
    if (Object.keys(ops).length) {
      item = await Ingredient.findOneAndUpdate(
        { _id: req.params.ingredientId, restaurantId },
        ops,
        { new: true }
      );
      if (!item) return res.status(404).json({ error: 'Ingredient not found' });
    }

    if (hasStockEdit && Number.isFinite(stockVal)) {
      await updateIngredientStock(
        restaurantId,
        [{ ingredientId: req.params.ingredientId, set: stockVal }],
        { source: 'manual', referenceType: 'manual', performedBy: req.user?.id },
      );
      item = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId });
      if (!item) return res.status(404).json({ error: 'Ingredient not found' });
    }

    res.json(item);
  } catch (err) {
    next(err);
  }
}

export async function deleteIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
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

    // Live-recompute cost from current ingredient prices (fixes stale ₹0 bug)
    for (const doc of recipes) {
      const costById = {};
      for (const line of doc.ingredients) {
        const ing = line.ingredientId;
        if (ing && ing._id) costById[ing._id.toString()] = ing.costPerUnit || 0;
      }
      const lines = doc.ingredients.map((l) => ({
        ingredientId: l.ingredientId?._id ?? l.ingredientId,
        quantity: l.quantity,
        unit: l.unit,
        variantQuantities: l.variantQuantities,
        // populated ingredient base unit, used by resolveQty for unit conversion
        _ingredientUnit: l.ingredientId?.unit,
      }));
      doc.calculatedCost = computeRecipeCost(lines, costById, doc.yield, {
        resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, l._ingredientUnit),
      });
    }

    res.json(recipes);
  } catch (err) {
    next(err);
  }
}

export async function upsertRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { menuItemId, ingredients, yield: recipeYield, sauceBlendNote } = req.body;
    if (!menuItemId) return res.status(400).json({ error: 'menuItemId is required' });

    const menuItem = await MenuItem.findOne({ _id: menuItemId, restaurantId });
    if (!menuItem) return res.status(404).json({ error: 'Menu item not found' });

    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
      ...(Array.isArray(i.variantQuantities) ? { variantQuantities: i.variantQuantities } : {}),
    }));

    const yieldVal = Number(recipeYield) || 1;
    let calculatedCost = 0;
    if (recipeIngredients.length > 0) {
      const ids = recipeIngredients.map((i) => i.ingredientId);
      const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
      const costById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.costPerUnit || 0]));
      const unitById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.unit]));
      calculatedCost = computeRecipeCost(recipeIngredients, costById, yieldVal, {
        resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, unitById[String(l.ingredientId)]),
      });
    }

    const recipe = await Recipe.findOneAndUpdate(
      { restaurantId, menuItemId },
      {
        $set: {
          ingredients: recipeIngredients,
          yield: yieldVal,
          calculatedCost,
          lastCostCalculatedAt: new Date(),
          ...(sauceBlendNote !== undefined
            ? { sauceBlendNote: sauceBlendNote || undefined }
            : {}),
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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { recipeId } = req.params;
    const { ingredients, yield: recipeYield, sauceBlendNote } = req.body;

    const recipe = await Recipe.findOne({ _id: recipeId, restaurantId });
    if (!recipe) return res.status(404).json({ error: 'Recipe not found' });

    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
      ...(Array.isArray(i.variantQuantities) ? { variantQuantities: i.variantQuantities } : {}),
    }));

    const yieldVal = Number(recipeYield) || 1;
    let calculatedCost = 0;
    if (recipeIngredients.length > 0) {
      const ids = recipeIngredients.map((i) => i.ingredientId);
      const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
      const costById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.costPerUnit || 0]));
      const unitById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.unit]));
      calculatedCost = computeRecipeCost(recipeIngredients, costById, yieldVal, {
        resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, unitById[String(l.ingredientId)]),
      });
    }

    recipe.ingredients = recipeIngredients;
    recipe.yield = yieldVal;
    recipe.calculatedCost = calculatedCost;
    recipe.lastCostCalculatedAt = new Date();
    if (sauceBlendNote !== undefined) recipe.sauceBlendNote = sauceBlendNote || undefined;
    await recipe.save();

    const updated = await Recipe.findById(recipe._id)
      .populate('menuItemId', 'name category price')
      .populate('ingredients.ingredientId', 'name unit costPerUnit')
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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    await Recipe.findOneAndDelete({ _id: req.params.recipeId, restaurantId });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ---------- Preparations (add-ons: chutneys, sauces; optional charge) ----------

async function computePreparationCost(restaurantId, ingredients, yieldVal) {
  if (!ingredients?.length) return 0;
  const ids = ingredients.map((i) => i.ingredientId);
  const ingDocs = await Ingredient.find({ _id: { $in: ids }, restaurantId }).lean();
  const costById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.costPerUnit || 0]));
  const unitById = Object.fromEntries(ingDocs.map((d) => [d._id.toString(), d.unit]));
  return computeRecipeCost(ingredients, costById, yieldVal, {
    resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, unitById[String(l.ingredientId)]),
  });
}

export async function listPreparations(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query.active !== 'false') filter.isActive = true;
    const items = await Preparation.find(filter)
      .sort({ name: 1 })
      .populate('ingredients.ingredientId', 'name unit costPerUnit')
      .lean();

    // Live-recompute cost from current ingredient prices (fixes stale ₹0 bug)
    for (const doc of items) {
      const costById = {};
      for (const line of doc.ingredients) {
        const ing = line.ingredientId;
        if (ing && ing._id) costById[ing._id.toString()] = ing.costPerUnit || 0;
      }
      const lines = doc.ingredients.map((l) => ({
        ingredientId: l.ingredientId?._id ?? l.ingredientId,
        quantity: l.quantity,
        unit: l.unit,
        variantQuantities: l.variantQuantities,
        // populated ingredient base unit, used by resolveQty for unit conversion
        _ingredientUnit: l.ingredientId?.unit,
      }));
      doc.calculatedCost = computeRecipeCost(lines, costById, doc.yield, {
        resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, l._ingredientUnit),
      });
    }

    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function createPreparation(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { name, ingredients, yield: prepYield, price, category } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const recipeIngredients = (ingredients || []).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      unit: i.unit || undefined,
      ...(Array.isArray(i.variantQuantities) ? { variantQuantities: i.variantQuantities } : {}),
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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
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
        ...(Array.isArray(i.variantQuantities) ? { variantQuantities: i.variantQuantities } : {}),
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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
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
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { supplierId, items, notes, expectedDeliveryAt } = req.body;
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'PO must have at least one item' });

    // 9 Teas #22: a PO holds exactly what was ordered. "Add this supplier's
    // items" (and the Restock batch panel) fill the form with EVERY item the
    // supplier carries, qty blank; the owner types quantities for the few they
    // want and submits. Blank rows used to be saved as orderedQty 0, so the PO,
    // its WhatsApp message and the Receive sheet listed every supplier item.
    // A line with no ingredient or no positive quantity was not ordered.
    const poItems = items
      .map((i) => ({
        ingredientId: i?.ingredientId,
        ingredientName: i?.ingredientName || '',
        orderedQty: Number(i?.orderedQty) || 0,
        unitCost: Number(i?.unitCost) || 0,
      }))
      .filter((i) => i.ingredientId && Number.isFinite(i.orderedQty) && i.orderedQty > 0);
    if (poItems.length === 0) {
      return res.status(400).json({ error: 'Enter a quantity for at least one item' });
    }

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
    if (await refuseIfInventoryV2(restaurantId, res)) return;
    const po = await PurchaseOrder.findOne({ _id: req.params.poId, restaurantId });
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status === 'received' || po.status === 'cancelled') {
      return res.status(400).json({ error: `PO is already ${po.status}` });
    }

    const receivedItems = req.body.items || [];

    // Pre-fetch ingredients for any line that requests purchase-unit conversion,
    // so we can read purchase.stockPerUnit without N extra DB round-trips.
    const purchaseUnitIds = receivedItems
      .filter((ri) => ri.receivedUnit === 'purchase')
      .map((ri) => ri.ingredientId);
    const spu = {}; // ingredientId (string) → stockPerUnit (number)
    if (purchaseUnitIds.length) {
      const ingDocs = await Ingredient.find(
        { _id: { $in: purchaseUnitIds }, restaurantId },
        { 'purchase.stockPerUnit': 1 }
      ).lean();
      for (const doc of ingDocs) {
        if (doc.purchase?.stockPerUnit > 0) {
          spu[doc._id.toString()] = doc.purchase.stockPerUnit;
        }
      }
    }

    let allReceived = true;
    const stockUpdates = [];
    const costOps = [];
    for (const ri of receivedItems) {
      const poItem = po.items.find((p) => p.ingredientId.toString() === ri.ingredientId);
      if (!poItem) continue;
      poItem.receivedQty = Number(ri.receivedQty) || 0;
      if (poItem.receivedQty < poItem.orderedQty) allReceived = false;
      if (poItem.receivedQty > 0) {
        // Convert to stock units when the line was expressed in purchase units
        // and the ingredient has a known pack ratio; otherwise use qty as-is.
        const stockPerUnit = ri.receivedUnit === 'purchase' ? (spu[ri.ingredientId] ?? null) : null;
        const delta = stockPerUnit !== null
          ? poItem.receivedQty * stockPerUnit
          : poItem.receivedQty;
        stockUpdates.push({ ingredientId: ri.ingredientId, delta });
      }
      if (poItem.unitCost) {
        costOps.push({
          updateOne: {
            filter: { _id: ri.ingredientId, restaurantId },
            update: { $set: { costPerUnit: poItem.unitCost } },
          },
        });
      }
    }

    po.status = allReceived ? 'received' : 'partial';
    po.receivedAt = new Date();
    po.totalAmount = po.items.reduce((sum, i) => sum + (i.receivedQty || i.orderedQty) * i.unitCost, 0);
    await po.save();

    if (costOps.length) await Ingredient.bulkWrite(costOps, { ordered: false });
    if (stockUpdates.length) {
      await updateIngredientStock(restaurantId, stockUpdates, {
        source: 'purchase_order',
        referenceType: 'purchase_order',
        referenceId: po._id,
        performedBy: req.user?.id,
      });
    }

    // Cash payment → book a linked cash expense so it flows into the Cash Register.
    if (req.body?.paymentMode === 'cash' && po.paymentStatus !== 'paid' && Number(po.totalAmount) > 0) {
      const now = new Date();
      const recorderName = req.user?.name || req.user?.email || '';
      const catId = req.body.expenseCategoryId && mongoose.Types.ObjectId.isValid(String(req.body.expenseCategoryId))
        ? req.body.expenseCategoryId : null;
      const exp = await Expense.create({
        restaurantId, type: 'expense', amount: Math.round((Number(po.totalAmount) || 0) * 100) / 100,
        occurredAt: now, category: catId, paymentMode: 'cash',
        paidTo: '', supplierId: po.supplierId || null, poId: po._id,
        spentBy: { staffId: null, name: recorderName },
        recordedBy: { userId: req.user?.id || null, name: recorderName, role: req.user?.role || '' },
        approval: { status: 'approved', by: req.user?.id || null, byName: recorderName, at: now, note: '' },
        notes: `Cash payment for PO ${po._id}`,
      });
      po.paymentStatus = 'paid';
      po.paidExpenseId = exp._id;
      await po.save();
    }

    res.json(po);
  } catch (err) {
    next(err);
  }
}

export async function updatePOStatus(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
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

export async function quickPurchase(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res)) return;
    const { ingredientId, quantity, unitCost, supplierId, note } = req.body;
    const qty = Number(quantity);
    if (!ingredientId) return res.status(400).json({ error: 'ingredientId is required' });
    if (!Number.isFinite(qty) || qty <= 0) return res.status(400).json({ error: 'Quantity must be greater than 0' });
    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId });
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    const set = {};
    if (unitCost != null && Number.isFinite(Number(unitCost)) && Number(unitCost) > 0) set.costPerUnit = Number(unitCost);
    if (supplierId) set.supplierId = supplierId;
    if (Object.keys(set).length) await Ingredient.updateOne({ _id: ingredientId, restaurantId }, { $set: set });

    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, delta: qty }],
      {
        source: 'purchase_order',
        referenceType: 'purchase_order',
        performedBy: req.user?.id,
        note: note ? String(note).slice(0, 500) : 'Quick stock add',
      }
    );

    // Optional: also record this purchase as a cash expense (void-reversible via inventoryItems).
    // Stock was already added above, so this just books the spend — no double-add.
    if (req.body.logAsExpense) {
      const expAmt = Math.round((Number(req.body.expenseAmount) || 0) * 100) / 100;
      const catId = req.body.expenseCategoryId;
      if (expAmt > 0 && catId && mongoose.Types.ObjectId.isValid(String(catId))) {
        const now = new Date();
        const recorderName = req.user?.name || req.user?.email || '';
        await Expense.create({
          restaurantId, type: 'expense', amount: expAmt, occurredAt: now,
          category: catId, paymentMode: req.body.paymentMode || 'cash', paidTo: req.body.paidTo || '',
          spentBy: { staffId: null, name: recorderName },
          recordedBy: { userId: req.user?.id || null, name: recorderName, role: req.user?.role || '' },
          approval: { status: 'approved', by: req.user?.id || null, byName: recorderName, at: now, note: '' },
          inventoryItems: [{ ingredientId, name: ing.name, unit: ing.unit, quantity: qty, amount: expAmt }],
          notes: 'Quick purchase',
        });
        // Set cost from this purchase when a unit cost wasn't explicitly given.
        if (!(unitCost != null && Number(unitCost) > 0)) {
          await Ingredient.updateOne({ _id: ingredientId, restaurantId }, { $set: { costPerUnit: Math.round((expAmt / qty) * 100) / 100 } });
        }
      }
    }

    const updated = await Ingredient.findOne({ _id: ingredientId, restaurantId });
    res.json(updated);
  } catch (err) { next(err); }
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
    if (await refuseIfInventoryV2(restaurantId, res,
      'This outlet is on the new inventory. Use All stock — Log waste — to record this.')) return;
    const { ingredientId, quantity, reason, notes } = req.body;
    if (!ingredientId || !quantity) return res.status(400).json({ error: 'ingredientId and quantity are required' });

    const ingredient = await Ingredient.findOne({ _id: ingredientId, restaurantId }).lean();
    if (!ingredient) return res.status(404).json({ error: 'Ingredient not found' });

    const wasteQty = Number(quantity);
    const newStock = Math.max(0, (Number(ingredient.currentStock) || 0) - wasteQty);

    const log = await WasteLog.create({
      restaurantId,
      ingredientId,
      ingredientName: ingredient.name,
      quantity: wasteQty,
      unit: ingredient.unit,
      reason: reason || 'other',
      loggedBy: req.user.id,
      loggedByName: req.user.name || req.user.email,
      notes,
    });

    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, set: newStock }],
      {
        source: 'waste_log',
        referenceType: 'waste_log',
        referenceId: log._id,
        performedBy: req.user?.id,
        note: reason || undefined,
      },
    );

    // Tick the ops checklist's waste task, if this outlet has one (fire-and-forget).
    markAutoSatisfied(restaurantId, 'waste_logged');

    res.status(201).json(log);
  } catch (err) {
    next(err);
  }
}

/**
 * Convert a calendar string ('YYYY-MM-DD' / 'YYYY-MM' / 'YYYY') interpreted in the given
 * IANA timezone into a UTC [start, end) window. DST-safe for month/year boundaries
 * because we recompute each boundary from local (y, m, d) components.
 */
function dateRangeInTZ(raw, timeZone, period) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const ymdToUtc = (y, m, d) => {
    const guess = Date.UTC(y, m - 1, d);
    const parts = fmt.formatToParts(new Date(guess));
    const g = (t) => +parts.find((p) => p.type === t).value;
    const seenUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return new Date(guess - (seenUtc - guess));
  };

  if (period === 'monthly') {
    const [y, m] = raw.split('-').map(Number);
    const start = ymdToUtc(y, m, 1);
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? y + 1 : y;
    return { start, end: ymdToUtc(ny, nm, 1) };
  }
  if (period === 'yearly') {
    const y = parseInt(raw.slice(0, 4), 10);
    return { start: ymdToUtc(y, 1, 1), end: ymdToUtc(y + 1, 1, 1) };
  }
  // daily
  const [y, m, d] = raw.split('-').map(Number);
  const start = ymdToUtc(y, m, d);
  const next = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const np = fmt.formatToParts(next);
  const g = (t) => +np.find((p) => p.type === t).value;
  const end = ymdToUtc(g('year'), g('month'), g('day'));
  return { start, end };
}

function parseStockReportPeriod(period, dateStr, timezone) {
  const p = period === 'monthly' || period === 'yearly' ? period : 'daily';
  const todayLocal = new Date().toLocaleDateString('en-CA', { timeZone: timezone }); // 'YYYY-MM-DD'
  const raw = dateStr && String(dateStr).trim() ? String(dateStr).trim() : todayLocal;
  return dateRangeInTZ(raw, timezone, p);
}

/**
 * Stock report.
 *
 * Closing is derived backward from the live `Ingredient.currentStock` so that the seeded
 * opening balance (written on createIngredient with no StockLog) is accounted for.
 *   closing(end) = currentStock − Σ(StockLog.quantity WHERE createdAt ≥ end)
 *   opening(start) = closing − periodDelta
 *
 * Period logs are bucketed by (type, sign-of-quantity) so we can separate preparation
 * outputs (+production) from raws consumed by those preps (−production).
 */
export async function stockReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
    const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
    const period = ['daily', 'monthly', 'yearly'].includes(req.query.period) ? req.query.period : 'daily';
    const { start, end } = parseStockReportPeriod(period, req.query.date, timezone);

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const ingredients = await Ingredient.find({ restaurantId, isActive: { $ne: false } }).sort({ name: 1 }).lean();

    const [sinceEndAgg, periodAgg] = await Promise.all([
      StockLog.aggregate([
        { $match: { restaurantId: rid, createdAt: { $gte: end } } },
        { $group: { _id: '$ingredientId', total: { $sum: '$quantity' } } },
      ]),
      StockLog.aggregate([
        { $match: { restaurantId: rid, createdAt: { $gte: start, $lt: end } } },
        {
          $group: {
            _id: {
              ingredientId: '$ingredientId',
              type: '$type',
              sign: { $cond: [{ $gte: ['$quantity', 0] }, 'pos', 'neg'] },
            },
            total: { $sum: '$quantity' },
          },
        },
      ]),
    ]);

    const sinceEndMap = Object.fromEntries(sinceEndAgg.map((x) => [x._id.toString(), x.total || 0]));

    const bucket = {}; // id -> { [type]: { pos, neg } }
    for (const row of periodAgg) {
      const id = row._id.ingredientId.toString();
      const type = row._id.type;
      const sign = row._id.sign;
      if (!bucket[id]) bucket[id] = {};
      if (!bucket[id][type]) bucket[id][type] = { pos: 0, neg: 0 };
      bucket[id][type][sign] += row.total || 0;
    }

    const round = (n) => Math.round(n * 1000) / 1000;

    const rows = ingredients.map((ing) => {
      const id = ing._id.toString();
      const b = bucket[id] || {};
      const purchase = b.purchase || { pos: 0, neg: 0 };
      const consumption = b.consumption || { pos: 0, neg: 0 };
      const waste = b.waste || { pos: 0, neg: 0 };
      const production = b.production || { pos: 0, neg: 0 };
      const adjustment = b.adjustment || { pos: 0, neg: 0 };

      const purchased = purchase.pos + purchase.neg;      // signed; typically all pos
      const produced = production.pos;                     // only prep outputs (+)
      const rawsInPrep = -production.neg;                  // raws consumed by prep
      const consumed = (-consumption.neg) + rawsInPrep;    // orders + prep usage
      const wasted = -waste.neg;
      const adjusted = adjustment.pos + adjustment.neg;    // net signed

      const received = purchased + produced;
      const currentStock = Number(ing.currentStock) || 0;
      const sinceEnd = sinceEndMap[id] || 0;
      const closing = currentStock - sinceEnd;
      const periodDelta = received - (consumed + wasted) + adjusted;
      const opening = closing - periodDelta;
      const variance = currentStock - closing;

      return {
        ingredientId: ing._id,
        name: ing.name,
        unit: ing.unit,
        opening: round(opening),
        purchased: round(purchased),
        produced: round(produced),
        consumed: round(consumed),
        wasted: round(wasted),
        adjusted: round(adjusted),
        received: round(received),
        closing: round(closing),
        currentStock: round(currentStock),
        variance: round(variance),
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        received: round((acc.received || 0) + r.received),
        consumed: round((acc.consumed || 0) + r.consumed),
        wasted: round((acc.wasted || 0) + r.wasted),
        adjusted: round((acc.adjusted || 0) + r.adjusted),
      }),
      {}
    );

    res.json({ period, start, end, timezone, rows, totals });
  } catch (err) {
    next(err);
  }
}

export async function stockTake(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res,
      'This outlet is on the new inventory. Use All stock — Count it — to record a stock take.')) return;
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items array required' });
    }

    const ids = items
      .map((r) => r?.ingredientId)
      .filter((id) => id && mongoose.Types.ObjectId.isValid(String(id)));
    const ingDocs = ids.length
      ? await Ingredient.find({ _id: { $in: ids }, restaurantId }).select('_id name currentStock unit').lean()
      : [];
    const ingMap = new Map(ingDocs.map((i) => [String(i._id), i]));

    const results = [];
    const updates = [];
    for (const row of items) {
      const { ingredientId, actualStock } = row || {};
      if (!ingredientId || actualStock === undefined || actualStock === null) continue;
      const ing = ingMap.get(String(ingredientId));
      if (!ing) continue;
      const expected = Number(ing.currentStock) || 0;
      const actual = Number(actualStock);
      if (!Number.isFinite(actual)) continue;
      const delta = actual - expected;
      if (Math.abs(delta) < 1e-9) {
        results.push({ ingredientId, name: ing.name, expected, actual, delta: 0, adjusted: false });
        continue;
      }
      updates.push({ ingredientId, set: actual });
      results.push({ ingredientId, name: ing.name, expected, actual, delta, adjusted: true });
    }

    if (updates.length) {
      await updateIngredientStock(restaurantId, updates, {
        source: 'stock_take',
        referenceType: 'stock_take',
        performedBy: req.user?.id,
      });
    }

    res.json({ results });
  } catch (err) {
    next(err);
  }
}

// ---------- Suggested par (Phase C) ----------

function emitParAccepted(restaurantId, payload) {
  try {
    const io = getIO();
    // Staff room: inventory is one of the areas the KDS device token is refused
    // over HTTP, so the push channel must not hand it over either.
    if (io) io.to(staffRoom(restaurantId)).emit('inventory:par_accepted', payload);
  } catch (_) { /* socket failures must not break the request */ }
}

export async function acceptSuggestedPar(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { ingredientId } = req.params;
    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId });
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
    if (ing.suggestedMinimumStock == null) {
      return res.status(400).json({ error: 'No suggestion available for this ingredient' });
    }
    ing.minimumStock = ing.suggestedMinimumStock;
    await ing.save();
    emitParAccepted(restaurantId, {
      ingredientId: String(ing._id),
      minimumStock: ing.minimumStock,
    });
    res.json(ing);
  } catch (err) {
    next(err);
  }
}

export async function acceptAllSuggestedPars(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const onlyUnset = req.body?.onlyUnset !== false; // default true
    const filter = {
      restaurantId,
      isActive: { $ne: false },
      suggestedMinimumStock: { $ne: null, $exists: true },
    };
    if (onlyUnset) filter.$or = [{ minimumStock: 0 }, { minimumStock: null }];

    const candidates = await Ingredient.find(filter, { _id: 1, suggestedMinimumStock: 1 }).lean();
    if (!candidates.length) return res.json({ accepted: 0 });

    const ops = candidates.map((c) => ({
      updateOne: {
        filter: { _id: c._id, restaurantId },
        update: { $set: { minimumStock: c.suggestedMinimumStock } },
      },
    }));
    const result = await Ingredient.bulkWrite(ops, { ordered: false });
    const accepted = result?.modifiedCount ?? ops.length;
    emitParAccepted(restaurantId, { bulk: true, accepted });
    res.json({ accepted });
  } catch (err) {
    next(err);
  }
}

// ---------- Make-a-batch (production) ----------

/**
 * POST /restaurants/:restaurantId/inventory/items/:id/produce
 * Body: { batches: number }
 *
 * For a 'made' ingredient with a productionRecipe:
 *   1. Consume components via updateIngredientStock(source:'order') → StockLog type 'consumption'
 *   2. Produce the made item via updateIngredientStock(source:'preparation') → StockLog type 'production'
 *   3. Refresh the made item's costPerUnit (Σ component.qty×component.costPerUnit / batchYield)
 *
 * Source choice:
 *   - 'order'       → sourceToLogType → 'consumption'  (used for component deductions)
 *   - 'preparation' → sourceToLogType → 'production'   (used for the made-item addition)
 */
export async function produce(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res,
      'This outlet is on the new inventory. Use All stock — Produce — to record this.')) return;
    const { id } = req.params;

    const item = await Ingredient.findOne({ _id: id, restaurantId }).lean();
    if (!item) return res.status(404).json({ error: 'Ingredient not found' });
    if (item.kind !== 'made') {
      return res.status(400).json({ error: 'Item must be of kind "made" to produce batches' });
    }
    const components = item.productionRecipe?.components;
    if (!components?.length) {
      return res.status(400).json({ error: 'Item has no productionRecipe components' });
    }
    const batchYield = Number(item.productionRecipe.batchYield) || 0;
    if (batchYield <= 0) {
      return res.status(400).json({ error: 'productionRecipe.batchYield must be > 0' });
    }

    const batches = Number(req.body.batches);
    if (!Number.isFinite(batches) || batches <= 0) {
      return res.status(400).json({ error: 'batches must be a positive number' });
    }

    // 1. Consume components — source:'order' → StockLog type 'consumption'
    const componentDeltas = components.map((c) => ({
      ingredientId: c.ingredientId,
      delta: -(batches * c.quantity),
    }));
    await updateIngredientStock(restaurantId, componentDeltas, {
      source: 'order',
      referenceType: 'preparation',
      referenceId: id,
      performedBy: req.user?.id,
      note: `Production batch: ${batches} batch(es) of ${item.name}`,
    });

    // 2. Produce the made item — source:'preparation' → StockLog type 'production'
    const madeQty = batches * batchYield;
    await updateIngredientStock(
      restaurantId,
      [{ ingredientId: id, delta: madeQty }],
      {
        source: 'preparation',
        referenceType: 'preparation',
        referenceId: id,
        performedBy: req.user?.id,
        note: `Production batch: ${batches} batch(es) yielding ${madeQty} units`,
      },
    );

    // 3. Refresh costPerUnit — load component ingredients for current costPerUnit values
    const compIds = components.map((c) => c.ingredientId);
    const compDocs = await Ingredient.find({ _id: { $in: compIds }, restaurantId }).lean();
    const costById = Object.fromEntries(compDocs.map((d) => [d._id.toString(), d.costPerUnit || 0]));
    const newCostPerUnit = computeRecipeCost(components, costById, batchYield);

    const updated = await Ingredient.findOneAndUpdate(
      { _id: id, restaurantId },
      { $set: { costPerUnit: newCostPerUnit } },
      { new: true },
    ).lean();

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

// ---------- Stock dashboard summary ----------

export async function stockDashboard(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    // Same active filter as GET /inventory/unified (which feeds the Restock
    // list), so the tile count and the list see the same ingredients.
    const ingredients = await Ingredient.find({ restaurantId, isActive: { $ne: false } }).lean();

    // BUG-014: one shared rule with the Restock page — see utils/restockStatus.js.
    const lowStock = ingredients.filter(needsRestock);
    const totalValue = ingredients.reduce((sum, i) => sum + (i.currentStock || 0) * (i.costPerUnit || 0), 0);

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

// ── Auto stock-link: suggestions + link/unlink (base menu items) ──────────────

/**
 * GET /restaurants/:restaurantId/inventory/stock-link-suggestions
 * For single-product menu items (NO recipe with ingredient lines), return the
 * current link + the best ingredient suggestion by name. Recipe-BOM items are excluded.
 */
export async function stockLinkSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [items, ingredients, recipes] = await Promise.all([
      MenuItem.find({ restaurantId }).select('_id name priceVariants stockLink').lean(),
      Ingredient.find({ restaurantId, isActive: { $ne: false } }).select('_id name unit').lean(),
      Recipe.find({ restaurantId }).select('menuItemId ingredients').lean(),
    ]);
    // Exclude menu items that have a recipe with >=1 ingredient line (BOM items untouched).
    const withRecipe = new Set(
      recipes.filter((r) => (r.ingredients || []).length > 0).map((r) => String(r.menuItemId)),
    );
    const ingById = Object.fromEntries(ingredients.map((i) => [String(i._id), i]));
    const rows = items
      .filter((m) => !withRecipe.has(String(m._id)))
      .map((m) => {
        const linkedId = m.stockLink?.ingredientId ? String(m.stockLink.ingredientId) : null;
        const suggestion = linkedId ? null : stockLinkMatch(m.name, ingredients);
        const suggestedId = suggestion ? String(suggestion.ingredientId) : null;
        return {
          menuItemId: String(m._id),
          name: m.name,
          hasVariants: (m.priceVariants || []).length > 0,
          linkedIngredientId: linkedId,
          linkedIngredientName: linkedId ? ingById[linkedId]?.name ?? null : null,
          suggestedIngredientId: suggestedId,
          suggestedIngredientName: suggestedId ? ingById[suggestedId]?.name ?? null : null,
          suggestionConfidence: suggestion?.confidence ?? 'none',
        };
      });
    res.json({ items: rows, ingredients });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/inventory/stock-links
 * Body: { links: [{ menuItemId, ingredientId, quantityPerSale? }] }
 */
export async function saveStockLinks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const links = Array.isArray(req.body?.links) ? req.body.links : [];
    const ops = links
      .filter((l) => l.menuItemId && l.ingredientId)
      .map((l) => ({
        updateOne: {
          filter: { _id: l.menuItemId, restaurantId },
          update: {
            $set: {
              stockLink: {
                ingredientId: l.ingredientId,
                quantityPerSale: Number(l.quantityPerSale) || 1,
              },
            },
          },
        },
      }));
    if (ops.length) await MenuItem.bulkWrite(ops);
    res.json({ updated: ops.length });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /restaurants/:restaurantId/inventory/stock-links/:menuItemId
 */
export async function removeStockLink(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { menuItemId } = req.params;
    await MenuItem.updateOne({ _id: menuItemId, restaurantId }, { $unset: { stockLink: 1 } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// ── Auto stock-link: add-on (modifier option) suggestions + link/unlink ───────

/**
 * GET /restaurants/:restaurantId/inventory/addon-link-suggestions
 * Distinct modifier-option labels across the menu + current ingredientLink + a
 * name-based ingredient suggestion. Linking is label-scoped (see saveAddonLinks).
 */
export async function addonLinkSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [items, ingredients] = await Promise.all([
      MenuItem.find({ restaurantId, 'modifierGroups.0': { $exists: true } }).select('modifierGroups').lean(),
      Ingredient.find({ restaurantId, isActive: { $ne: false } }).select('_id name unit').lean(),
    ]);
    const ingById = Object.fromEntries(ingredients.map((i) => [String(i._id), i]));
    // distinct option label → { count, existing link }
    const byLabel = new Map();
    for (const m of items) {
      for (const g of m.modifierGroups || []) {
        for (const o of g.options || []) {
          if (!o.label) continue;
          const cur = byLabel.get(o.label) || { count: 0, link: null };
          cur.count += 1;
          if (!cur.link && o.ingredientLink?.ingredientId) cur.link = o.ingredientLink;
          byLabel.set(o.label, cur);
        }
      }
    }
    const rows = [...byLabel.entries()].map(([label, { count, link }]) => {
      const linkedId = link?.ingredientId ? String(link.ingredientId) : null;
      const suggestion = linkedId ? null : stockLinkMatch(label, ingredients);
      const suggestedId = suggestion ? String(suggestion.ingredientId) : null;
      return {
        label,
        count,
        linkedIngredientId: linkedId,
        linkedIngredientName: linkedId ? ingById[linkedId]?.name ?? null : null,
        linkedQuantity: link?.quantity ?? null,
        linkedUnit: link?.unit ?? null,
        suggestedIngredientId: suggestedId,
        suggestedIngredientName: suggestedId ? ingById[suggestedId]?.name ?? null : null,
        suggestionConfidence: suggestion?.confidence ?? 'none',
      };
    });
    res.json({ items: rows, ingredients });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/inventory/addon-links
 * Body: { links: [{ optionLabel, ingredientId, quantity, unit }] }
 * Sets ingredientLink on EVERY option with that label across the menu (link once, applies everywhere).
 */
export async function saveAddonLinks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const links = Array.isArray(req.body?.links) ? req.body.links : [];
    let updated = 0;
    for (const l of links) {
      if (!l.optionLabel || !l.ingredientId) continue;
      const r = await MenuItem.updateMany(
        { restaurantId, 'modifierGroups.options.label': l.optionLabel },
        { $set: { 'modifierGroups.$[].options.$[o].ingredientLink': { ingredientId: l.ingredientId, quantity: Number(l.quantity) || 0, unit: l.unit } } },
        { arrayFilters: [{ 'o.label': l.optionLabel }] },
      );
      updated += r.modifiedCount || 0;
    }
    res.json({ updated });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /restaurants/:restaurantId/inventory/addon-links/:label
 */
export async function removeAddonLink(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const label = req.params.label;
    await MenuItem.updateMany(
      { restaurantId, 'modifierGroups.options.label': label },
      { $unset: { 'modifierGroups.$[].options.$[o].ingredientLink': '' } },
      { arrayFilters: [{ 'o.label': label }] },
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
