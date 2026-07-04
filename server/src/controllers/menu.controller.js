import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { detectCategoryType, getFoodGraphPairings } from '../services/foodGraph.service.js';
import { UNIVERSAL_PAIRINGS } from '../data/foodGraph.js';
import { getAICache, setAICache, deleteAICacheByPattern } from '../services/aiCache.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { validateComboItems, calculateComboSavings, recalculateComboSavingsForItem } from '../services/combo.service.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';
import client, { AI_MODELS } from '../services/claudeClient.js';
import DynoStockChange from '../models/DynoStockChange.js';
import { getActivePriceOverrides } from '../services/offerPrice.service.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';

async function enqueueStockSync(restaurant, item) {
  if (!restaurant?.integrations?.dyno?.enabled) return;
  const inserts = [];
  const sw = item.externalIds?.swiggyItemId;
  const zo = item.externalIds?.zomatoItemId;
  if (sw && restaurant.integrations.dyno.swiggyResId) {
    inserts.push({
      restaurantId: item.restaurantId,
      vendor: 'swiggy',
      entityType: 'item',
      entityId: sw,
      stockStatus: !!item.isAvailable,
    });
  }
  if (zo && restaurant.integrations.dyno.zomatoResId) {
    inserts.push({
      restaurantId: item.restaurantId,
      vendor: 'zomato',
      entityType: 'item',
      entityId: zo,
      stockStatus: !!item.isAvailable,
    });
  }
  if (inserts.length) {
    await DynoStockChange.insertMany(inserts).catch((err) =>
      console.error('[dyno] enqueue stock change failed:', err.message)
    );
  }
}

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listItems(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { category, isAvailable, isVeg, search } = req.query;
    const filter = { restaurantId };
    if (category) filter.category = category;
    if (isAvailable !== undefined) filter.isAvailable = isAvailable === 'true';
    if (isVeg !== undefined) filter.isVeg = isVeg === 'true';
    if (search && String(search).trim()) {
      filter.$or = [
        { name: { $regex: String(search).trim(), $options: 'i' } },
        { description: { $regex: String(search).trim(), $options: 'i' } },
      ];
    }
    // Use .lean() so we can attach computed fields without touching stored docs.
    const items = await MenuItem.find(filter).sort({ category: 1, sortOrder: 1 }).lean();

    // Attach offerPrice (active price_override) — computed per response, never stored.
    const overrides = await getActivePriceOverrides(restaurantId);
    const itemsWithOfferPrice = overrides.size === 0
      ? items
      : items.map((item) => {
          const override = overrides.get(String(item._id));
          return override !== undefined ? { ...item, offerPrice: override } : item;
        });

    // Ordering surfaces (Fast POS / take-order via /menu/order-items) hide items outside the
    // current service slot — same as the customer PWA. The owner menu editor (/menu/items) is
    // left untouched so all items stay editable. If no slot is active, everything shows.
    let finalItems = itemsWithOfferPrice;
    if (req.originalUrl?.includes('/order-items')) {
      const rest = await Restaurant.findById(restaurantId).select('settings.serviceSlots settings.timezone').lean();
      const currentSlotIds = getCurrentSlotIds(rest);
      if (currentSlotIds.length > 0) {
        finalItems = itemsWithOfferPrice.filter((item) => currentSlotIds.some((sid) => isItemAvailableInSlot(item, sid)));
      }
    }

    res.json(finalItems);
  } catch (err) {
    next(err);
  }
}

export async function listCategories(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const categories = await MenuItem.distinct('category', { restaurantId });
    res.json(categories.filter(Boolean).sort());
  } catch (err) {
    next(err);
  }
}

/** Aggregate item quantities from orders (served/delivered) in the last 90 days. */
function buildItemQuantityMap(orders) {
  const map = {};
  orders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const id = item.menuItemId?.toString?.();
      if (!id) return;
      if (!map[id]) map[id] = { quantity: 0, revenue: 0 };
      const q = Number(item.quantity) || 0;
      const p = Number(item.price) || 0;
      map[id].quantity += q;
      map[id].revenue += p * q;
    });
  });
  return map;
}

export async function getUpsellIntelligence(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const since = new Date();
    since.setDate(since.getDate() - 90);
    const orders = await Order.find({
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: since },
    })
      .select('items')
      .lean();
    const qtyMap = buildItemQuantityMap(orders);
    const menuItems = await MenuItem.find({ restaurantId })
      .select('_id name category')
      .lean();
    const byId = {};
    menuItems.forEach((m) => {
      byId[m._id.toString()] = { _id: m._id, name: m.name, category: m.category || '' };
    });
    const withQty = menuItems.map((m) => {
      const id = m._id.toString();
      const q = qtyMap[id];
      return {
        _id: m._id,
        name: m.name,
        category: m.category || '',
        quantity: q ? q.quantity : 0,
        revenue: q ? q.revenue : 0,
      };
    });
    const byQuantity = [...withQty].filter((d) => d.quantity > 0).sort((a, b) => b.quantity - a.quantity);
    const bestSelling = byQuantity.slice(0, 20).map((d) => ({
      _id: d._id,
      name: d.name,
      category: d.category,
      quantity: d.quantity,
    }));
    const notSelling = withQty.filter((d) => d.quantity === 0).map((d) => ({ _id: d._id, name: d.name, category: d.category }));
    const byCategory = {};
    withQty.forEach((d) => {
      const cat = d.category || 'Other';
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(d);
    });
    const bestByCategory = {};
    Object.keys(byCategory).forEach((cat) => {
      const list = [...byCategory[cat]].sort((a, b) => b.quantity - a.quantity);
      const top = list[0];
      if (top) bestByCategory[cat] = { _id: top._id, name: top.name, category: top.category, quantity: top.quantity };
    });
    res.json({ bestSelling, notSelling, bestByCategory: Object.values(bestByCategory) });
  } catch (err) {
    next(err);
  }
}

function normalizeZonePrices(arr) {
  if (!Array.isArray(arr)) return undefined;
  const out = [];
  const seen = new Set();
  for (const z of arr) {
    const zone = String(z?.zone ?? '').trim();
    const price = Number(z?.price);
    if (!zone || Number.isNaN(price) || price < 0) continue;
    if (seen.has(zone)) continue;
    seen.add(zone);
    out.push({ zone, price });
  }
  return out.length ? out : undefined;
}

function normalizePriceVariants(arr) {
  if (!Array.isArray(arr)) return undefined;
  const out = [];
  const keys = new Set();
  for (const v of arr) {
    const key = String(v?.key ?? '').trim();
    const label = String(v?.label ?? '').trim();
    const price = Number(v?.price);
    if (!key || !label || Number.isNaN(price)) continue;
    if (keys.has(key)) continue;
    keys.add(key);
    const entry = { key, label, price };
    const vzp = normalizeZonePrices(v?.zonePrices);
    if (vzp) entry.zonePrices = vzp;
    out.push(entry);
  }
  return out.length ? out : undefined;
}

function normalizeModifierGroups(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  const out = [];
  for (const g of arr) {
    const id = String(g?.id ?? '').trim() || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const name = String(g?.name ?? '').trim();
    if (!name) continue;
    const options = (Array.isArray(g?.options) ? g.options : [])
      .filter((o) => o && String(o?.label ?? '').trim())
      .map((o) => {
        const opt = {
          id: String(o?.id ?? '').trim() || `opt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          label: String(o?.label ?? '').trim(),
          priceAdjust: Number(o?.priceAdjust) || 0,
        };
        const pid = o?.preparationId;
        if (pid && mongoose.Types.ObjectId.isValid(String(pid))) {
          opt.preparationId = pid;
        }
        return opt;
      });
    out.push({
      id,
      name,
      required: g?.required === true,
      min: Number(g?.min) || 0,
      max: Math.max(1, Number(g?.max) || 1),
      options,
    });
  }
  return out.length ? out : undefined;
}

export async function createItem(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const {
      category,
      name,
      description,
      price,
      isVeg,
      spiceLevel,
      prepTime,
      sortOrder,
      imageUrl,
      priceVariants: rawVariants,
      variantType,
      ingredients,
      allergens,
      tasteProfile,
    } = req.body;
    if (!category || !name || price == null) {
      return res.status(400).json({ error: 'category, name, and price required' });
    }
    const priceVariants = normalizePriceVariants(rawVariants);
    const modifierGroups = normalizeModifierGroups(req.body.modifierGroups);
    const item = await MenuItem.create({
      restaurantId,
      category: String(category).trim(),
      name: String(name).trim(),
      description: description ? String(description).trim() : undefined,
      price: Number(price),
      priceVariants: priceVariants || undefined,
      modifierGroups: modifierGroups || undefined,
      variantType: ['portion', 'zone', 'serving', 'piece', 'custom'].includes(variantType) ? variantType : undefined,
      isVeg: isVeg !== false,
      isJain: req.body.isJain === true,
      isVegan: req.body.isVegan === true,
      spiceLevel: ['none', 'mild', 'medium', 'hot'].includes(spiceLevel) ? spiceLevel : 'none',
      prepTime: Number(prepTime) || 10,
      sortOrder: Number(sortOrder) || 0,
      imageUrl: imageUrl || undefined,
      ingredients: ingredients ? String(ingredients).trim() : undefined,
      allergens: Array.isArray(allergens) ? allergens.filter((a) => String(a).trim()).map((a) => String(a).trim()) : undefined,
      tasteProfile: tasteProfile ? String(tasteProfile).trim() : undefined,
      stockTrackingEnabled: req.body.stockTrackingEnabled === true,
      dailyStock: Number(req.body.dailyStock) || 0,
      stockRemaining: Number(req.body.dailyStock) || 0,
      courseOrder: Number(req.body.courseOrder) || 3,
      stationName: req.body.stationName ? String(req.body.stationName).trim() : undefined,
      isManualBestseller: req.body.isManualBestseller === true,
      isTodaysSpecial: req.body.isTodaysSpecial === true,
      isChefSpecial: req.body.isChefSpecial === true,
      isLimitedTime: req.body.isLimitedTime === true,
      limitedUntil: req.body.limitedUntil ? new Date(req.body.limitedUntil) : undefined,
      availableInSlots: Array.isArray(req.body.availableInSlots) && req.body.availableInSlots.length > 0 ? req.body.availableInSlots : undefined,
      zonePricingMode: ['inherit', 'explicit', 'none'].includes(req.body.zonePricingMode) ? req.body.zonePricingMode : 'inherit',
      zonePrices: normalizeZonePrices(req.body.zonePrices),
    });
    if (req.body.isCombo === true && Array.isArray(req.body.comboItems)) {
      const result = await validateComboItems(restaurantId, req.body.comboItems);
      if (!result.valid) return res.status(400).json({ error: result.error });
      item.isCombo = true;
      item.comboItems = req.body.comboItems;
      item.comboSavings = calculateComboSavings(item.price, result.items);
      await item.save();
    }
    deleteAICacheByPattern('menu-intelligence:' + restaurantId).catch(() => {});
    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
}

export async function updateItem(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { itemId } = req.params;
    const updates = { ...req.body };
    delete updates._id;
    delete updates.restaurantId;
    const allowed = [
      'category',
      'name',
      'description',
      'price',
      'imageUrl',
      'isVeg',
      'isJain',
      'isVegan',
      'spiceLevel',
      'prepTime',
      'isAvailable',
      'unavailableReason',
      'isTodaysSpecial',
      'isChefSpecial',
      'isManualBestseller',
      'isLimitedTime',
      'limitedUntil',
      'availableInSlots',
      'sortOrder',
      'priceVariants',
      'modifierGroups',
      'variantType',
      'ingredients',
      'allergens',
      'tasteProfile',
      'stockTrackingEnabled',
      'dailyStock',
      'stockRemaining',
      'courseOrder',
      'stationName',
      'isCombo',
      'comboItems',
      'comboSavings',
      'zonePricingMode',
      'zonePrices',
      'stockLink',
    ];
    const filtered = {};
    for (const k of allowed) {
      if (updates[k] !== undefined) filtered[k] = updates[k];
    }
    if (filtered.spiceLevel && !['none', 'mild', 'medium', 'hot'].includes(filtered.spiceLevel)) {
      delete filtered.spiceLevel;
    }
    if (filtered.priceVariants !== undefined) {
      const normalized = normalizePriceVariants(filtered.priceVariants);
      filtered.priceVariants = Array.isArray(normalized) && normalized.length > 0 ? normalized : [];
    }
    if (filtered.zonePricingMode !== undefined && !['inherit', 'explicit', 'none'].includes(filtered.zonePricingMode)) {
      filtered.zonePricingMode = 'inherit';
    }
    if (filtered.zonePrices !== undefined) {
      filtered.zonePrices = normalizeZonePrices(filtered.zonePrices) ?? [];
    }
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { $set: filtered },
      { new: true, runValidators: true }
    );
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    if (filtered.isAvailable !== undefined) {
      try {
        const restaurant = await Restaurant.findById(item.restaurantId);
        await enqueueStockSync(restaurant, item);
      } catch (err) {
        console.error('stock sync enqueue failed', err);
      }
    }
    if (filtered.isCombo === true && Array.isArray(filtered.comboItems)) {
      const result = await validateComboItems(restaurantId, filtered.comboItems);
      if (!result.valid) return res.status(400).json({ error: result.error });
      item.comboSavings = calculateComboSavings(item.price, result.items);
      await item.save();
    }
    if (filtered.price != null) {
      recalculateComboSavingsForItem(restaurantId, itemId).catch(() => {});
    }
    deleteAICacheByPattern('menu-intelligence:' + restaurantId).catch(() => {});
    res.json(item);
  } catch (err) {
    next(err);
  }
}

export async function resetAllStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const result = await MenuItem.updateMany(
      { restaurantId, stockTrackingEnabled: true },
      [{ $set: { stockRemaining: '$dailyStock', isAvailable: true, unavailableReason: null } }]
    );
    res.json({ modifiedCount: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}

export async function deleteItem(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { itemId } = req.params;
    const item = await MenuItem.findOneAndDelete({ _id: itemId, restaurantId });
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    deleteAICacheByPattern('menu-intelligence:' + restaurantId).catch(() => {});
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

function parseCSV(csvString) {
  const lines = String(csvString).split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return { headers: [], rows: [] };
  const headerLine = lines[0];
  const headers = headerLine.split(',').map((h) => h.trim().toLowerCase().replace(/^["']|["']$/g, ''));
  const rows = [];
    for (let i = 1; i < lines.length; i++) {
    const values = [];
    let current = '';
    let inQuotes = false;
    for (let j = 0; j < lines[i].length; j++) {
      const ch = lines[i][j];
      if (ch === '"' || ch === "'") {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else if (ch !== '\t' || inQuotes) {
        current += ch;
      }
    }
    values.push(current.trim());
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] !== undefined ? values[idx] : '';
    });
    rows.push(row);
  }
  return { headers, rows };
}

function parseBool(val, defaultValue = false) {
  if (val == null || val === '') return defaultValue;
  const v = String(val).trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'y') return true;
  if (v === 'no' || v === 'false' || v === '0' || v === 'n') return false;
  return defaultValue;
}

function parseIsVeg(val) {
  if (val == null || val === '') return true;
  const v = String(val).trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'veg') return true;
  if (v === 'no' || v === 'false' || v === '0' || v === 'non-veg' || v === 'nonveg') return false;
  return true;
}

function getRowVal(row, ...keys) {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

export async function importCsv(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const csvRaw = req.body?.csv ?? req.body?.data;
    const mode = (req.body?.mode ?? req.query?.mode ?? 'merge').toLowerCase() === 'replace' ? 'replace' : 'merge';
    if (!csvRaw || typeof csvRaw !== 'string') {
      return res.status(400).json({ error: 'Request body must include csv (string)' });
    }
    const { rows } = parseCSV(csvRaw);
    const errors = [];
    let created = 0;
    let updated = 0;

    if (mode === 'replace') {
      await MenuItem.deleteMany({ restaurantId });
    }

    const spiceLevels = ['none', 'mild', 'medium', 'hot'];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const rowNum = rowIndex + 2;
      const name = getRowVal(row, 'name', 'item') || (row.name ?? row.item ?? '').trim();
      const category = getRowVal(row, 'category') || (row.category ?? '').trim();
      const priceVal = row.price ?? row.price_non_ac ?? '';
      const price = Number(priceVal);
      if (!name || !category) {
        errors.push({ row: rowNum, message: 'name and category required' });
        continue;
      }
      if (Number.isNaN(price) || price < 0) {
        errors.push({ row: rowNum, message: 'valid price required' });
        continue;
      }
      const description = getRowVal(row, 'description') || undefined;
      const isVeg = parseIsVeg(row.isVeg ?? row.isveg ?? row.is_veg ?? row.veg);
      const isJain = parseBool(row.isJain ?? row.is_jain ?? row.jain, false);
      const isVegan = parseBool(row.isVegan ?? row.is_vegan ?? row.vegan, false);
      const spiceLevel = spiceLevels.includes((row.spiceLevel ?? row.spicelevel ?? row.spice_level ?? '').toLowerCase())
        ? (row.spiceLevel ?? row.spicelevel ?? row.spice_level).toLowerCase()
        : 'none';
      const prepTime = Math.max(0, Number(row.prepTime ?? row.preptime ?? row.prep_time ?? 10) || 10);
      const sortOrder = Number(row.sortOrder ?? row.sortorder ?? row.sort_order ?? 0) || 0;
      const courseOrder = Math.min(5, Math.max(1, Number(row.courseOrder ?? row.course_order ?? 3) || 3));

      let priceVariants = undefined;
      const priceAc = row.price_ac != null && row.price_ac !== '' ? Number(row.price_ac) : null;
      const priceNonAc = row.price_non_ac != null && row.price_non_ac !== '' ? Number(row.price_non_ac) : null;
      const priceSmall = row.price_small != null && row.price_small !== '' ? Number(row.price_small) : null;
      const priceMedium = row.price_medium != null && row.price_medium !== '' ? Number(row.price_medium) : null;
      const priceLarge = row.price_large != null && row.price_large !== '' ? Number(row.price_large) : null;

      if (!Number.isNaN(priceAc) && priceAc >= 0 && !Number.isNaN(priceNonAc) && priceNonAc >= 0) {
        priceVariants = [
          { key: 'non_ac', label: 'Non-AC', price: priceNonAc },
          { key: 'ac', label: 'AC', price: priceAc },
        ];
      } else if (!Number.isNaN(priceSmall) && priceSmall >= 0 && !Number.isNaN(priceMedium) && priceMedium >= 0 && !Number.isNaN(priceLarge) && priceLarge >= 0) {
        priceVariants = [
          { key: 'small', label: 'Small', price: priceSmall },
          { key: 'medium', label: 'Medium', price: priceMedium },
          { key: 'large', label: 'Large', price: priceLarge },
        ];
      } else if (!Number.isNaN(priceAc) && priceAc >= 0) {
        priceVariants = [{ key: 'ac', label: 'AC', price: priceAc }];
        if (price !== priceAc) priceVariants.unshift({ key: 'default', label: 'Default', price });
      }

      const ingredients = getRowVal(row, 'ingredients') || undefined;
      const allergensRaw = getRowVal(row, 'allergens');
      const allergens = allergensRaw ? allergensRaw.split(',').map((a) => a.trim()).filter(Boolean) : undefined;
      const tasteProfile = getRowVal(row, 'tasteProfile', 'taste_profile') || undefined;
      const isTodaysSpecial = parseBool(row.isTodaysSpecial ?? row.is_todays_special ?? row.todays_special, false);
      const isChefSpecial = parseBool(row.isChefSpecial ?? row.is_chef_special ?? row.chef_special, false);
      const isManualBestseller = parseBool(row.isManualBestseller ?? row.is_manual_bestseller ?? row.bestseller, false);
      const isLimitedTime = parseBool(row.isLimitedTime ?? row.is_limited_time ?? row.limited_time, false);
      const limitedUntilRaw = getRowVal(row, 'limitedUntil', 'limited_until');
      const limitedUntil = limitedUntilRaw ? new Date(limitedUntilRaw) : undefined;
      const stockTrackingEnabled = parseBool(row.stockTrackingEnabled ?? row.stock_tracking ?? row.track_stock, false);
      const dailyStock = stockTrackingEnabled ? Math.max(0, Number(row.dailyStock ?? row.daily_stock ?? 0) || 0) : 0;
      const stationName = getRowVal(row, 'stationName', 'station_name', 'station') || undefined;
      const imageUrl = getRowVal(row, 'imageUrl', 'image_url', 'image') || undefined;

      const payload = {
        restaurantId,
        category,
        name,
        description,
        price: priceVariants?.length ? priceVariants[0].price : price,
        priceVariants: priceVariants || undefined,
        variantType: priceVariants?.length === 3 ? 'portion' : priceVariants?.length === 2 && priceVariants.some((v) => v.key === 'ac') ? 'zone' : undefined,
        isVeg,
        isJain,
        isVegan,
        spiceLevel,
        prepTime,
        sortOrder,
        courseOrder,
        ingredients,
        allergens,
        tasteProfile,
        isTodaysSpecial,
        isChefSpecial,
        isManualBestseller,
        isLimitedTime,
        limitedUntil,
        stockTrackingEnabled,
        dailyStock: stockTrackingEnabled ? dailyStock : 0,
        stockRemaining: stockTrackingEnabled ? dailyStock : 0,
        stationName,
        imageUrl,
      };

      if (mode === 'merge') {
        const existing = await MenuItem.findOne({ restaurantId, name, category });
        if (existing) {
          const update = {
            description: payload.description,
            price: payload.price,
            priceVariants: payload.priceVariants ?? existing.priceVariants ?? [],
            variantType: payload.variantType ?? existing.variantType,
            isVeg: payload.isVeg,
            isJain: payload.isJain,
            isVegan: payload.isVegan,
            spiceLevel: payload.spiceLevel,
            prepTime: payload.prepTime,
            sortOrder: payload.sortOrder,
            courseOrder: payload.courseOrder,
            ingredients: payload.ingredients,
            allergens: payload.allergens,
            tasteProfile: payload.tasteProfile,
            isTodaysSpecial: payload.isTodaysSpecial,
            isChefSpecial: payload.isChefSpecial,
            isManualBestseller: payload.isManualBestseller,
            isLimitedTime: payload.isLimitedTime,
            limitedUntil: payload.limitedUntil,
            stockTrackingEnabled: payload.stockTrackingEnabled,
            dailyStock: payload.dailyStock,
            stockRemaining: payload.stockTrackingEnabled ? payload.dailyStock : existing.stockRemaining ?? 0,
            stationName: payload.stationName,
            imageUrl: payload.imageUrl ?? existing.imageUrl,
          };
          await MenuItem.updateOne({ _id: existing._id }, { $set: update });
          updated++;
        } else {
          await MenuItem.create(payload);
          created++;
        }
      } else {
        await MenuItem.create(payload);
        created++;
      }
    }

    res.json({ created, updated, errors });
  } catch (err) {
    next(err);
  }
}

const CSV_TEMPLATE_HEADER = [
  'name',
  'category',
  'description',
  'price',
  'isVeg',
  'isJain',
  'isVegan',
  'spiceLevel',
  'prepTime',
  'sortOrder',
  'courseOrder',
  'price_non_ac',
  'price_ac',
  'price_small',
  'price_medium',
  'price_large',
  'ingredients',
  'allergens',
  'tasteProfile',
  'isTodaysSpecial',
  'isChefSpecial',
  'isManualBestseller',
  'isLimitedTime',
  'limitedUntil',
  'stockTrackingEnabled',
  'dailyStock',
  'stationName',
  'imageUrl',
].join(',');

const CSV_TEMPLATE_HEADER_CLOUD_KITCHEN = [
  'name',
  'category',
  'description',
  'price',
  'isVeg',
  'isJain',
  'isVegan',
  'spiceLevel',
  'prepTime',
  'sortOrder',
  'courseOrder',
  'price_small',
  'price_medium',
  'price_large',
  'ingredients',
  'allergens',
  'tasteProfile',
  'isTodaysSpecial',
  'isChefSpecial',
  'isManualBestseller',
  'isLimitedTime',
  'limitedUntil',
  'stockTrackingEnabled',
  'dailyStock',
  'stationName',
  'imageUrl',
].join(',');

const CSV_TEMPLATE_ROWS = [
  'Paneer Tikka,Starters,Grilled cottage cheese,100,yes,no,no,mild,10,0,1,,,80,100,120,Paneer tomatoes spices,,Creamy smoky,yes,no,no,no,,no,0,,,',
  'Cold Brew,Cold Coffee,Smooth slow-steeped coffee,180,yes,no,no,none,5,0,5,,,150,180,210,Coffee water,,Smooth bold,no,no,yes,no,,no,0,,,',
];

const CSV_TEMPLATE_ROWS_CLOUD_KITCHEN = [
  'Paneer Tikka,Starters,Grilled cottage cheese,100,yes,no,no,mild,10,0,1,80,100,120,Paneer tomatoes spices,,Creamy smoky,yes,no,no,no,,no,0,,,',
  'Cold Brew,Cold Coffee,Smooth slow-steeped coffee,180,yes,no,no,none,5,0,5,150,180,210,Coffee water,,Smooth bold,no,no,yes,no,,no,0,,,',
];

export async function getCsvTemplate(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('segment').lean();
    const isCloudKitchen = restaurant?.segment === 'cloud_kitchen';
    const header = isCloudKitchen ? CSV_TEMPLATE_HEADER_CLOUD_KITCHEN : CSV_TEMPLATE_HEADER;
    const rows = isCloudKitchen ? CSV_TEMPLATE_ROWS_CLOUD_KITCHEN : CSV_TEMPLATE_ROWS;
    const csv = `${header}\n${rows.join('\n')}\n`;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="menu-import-template.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

export async function syncZomato(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const apiKey = process.env.ZOMATO_API_KEY;
    const restaurantId = req.params.restaurantId;
    if (!apiKey) {
      return res.status(503).json({
        error: 'Zomato API sync is not configured. Set ZOMATO_API_KEY and Zomato restaurant ID to enable.',
        configured: false,
      });
    }
    return res.status(501).json({
      error: 'Zomato API sync is not yet implemented. Use the CSV template and import for now.',
      configured: true,
    });
  } catch (err) {
    next(err);
  }
}

export async function getMenuIntelligence(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const cacheKey = 'menu-intelligence:' + restaurantId;
    const cached = await getAICache(cacheKey);
    if (cached) return res.json(cached);

    const [items, restaurant] = await Promise.all([
      MenuItem.find({ restaurantId }).select('_id name category courseOrder price imageUrl isAvailable').lean(),
      Restaurant.findById(restaurantId).select('segment settings.upsell plan.tier').lean(),
    ]);
    const segment = restaurant?.segment || null;
    const availableItems = items.filter((i) => i.isAvailable !== false);

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const orderCount = await Order.countDocuments({
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: thirtyDaysAgo },
    });
    const mode = orderCount < 50 ? 'day1' : orderCount < 500 ? 'learning' : 'full';

    // Category balance
    const categoryBalance = {};
    for (const item of availableItems) {
      const { categoryType } = detectCategoryType(item);
      const type = categoryType || 'unknown';
      if (!categoryBalance[type]) categoryBalance[type] = { categoryType: type, count: 0, items: [] };
      categoryBalance[type].count++;
      categoryBalance[type].items.push({ id: item._id, name: item.name });
    }
    const categoryBalanceArr = Object.values(categoryBalance).sort((a, b) => b.count - a.count);

    // Category gaps
    const categoryGaps = [];
    const beverageTypes = ['hot_beverage', 'cold_beverage', 'filter_coffee_category'];
    const bevTypesPresent = beverageTypes.filter((t) => categoryBalance[t]?.count > 0);
    if (segment === 'cafe' && bevTypesPresent.length < 2) {
      categoryGaps.push({
        message: `Only ${bevTypesPresent.length} beverage type(s) found. Cafes typically need hot beverages, cold beverages, and specialty coffee.`,
        severity: 'warning',
      });
    }
    if (segment === 'qsr' && !categoryBalance['qsr_sides']?.count) {
      categoryGaps.push({ message: 'No sides (fries, wedges, etc.) detected. QSR menus benefit from sides.', severity: 'warning' });
    }

    // Price gaps
    const priceGaps = [];
    const prices = availableItems.map((i) => i.price).filter(Boolean).sort((a, b) => a - b);
    if (prices.length > 0) {
      if (prices[0] > 100) {
        priceGaps.push({ message: `No items under ₹100. Consider adding affordable options for price-sensitive customers.` });
      }
      if (prices.length > 3 && prices[prices.length - 1] - prices[0] > 500) {
        const mid = Math.floor(prices.length / 2);
        if (prices[mid + 1] - prices[mid] > 200) {
          priceGaps.push({ message: `Large price gap detected in mid-range. Consider filling the ₹${prices[mid]}–₹${prices[mid + 1]} range.` });
        }
      }
    }

    // Pairing opportunities
    const customPairings = restaurant?.settings?.upsell?.customPairings || [];
    const configuredTriggerIds = new Set(customPairings.map((p) => p.triggerItemId?.toString()));
    const pairingOpportunities = [];
    for (const item of availableItems) {
      if (configuredTriggerIds.has(item._id.toString())) continue;
      const { categoryType } = detectCategoryType(item);
      if (!categoryType) continue;
      const partnerTypes = UNIVERSAL_PAIRINGS[categoryType];
      if (!partnerTypes) continue;
      const availablePartners = [];
      for (const pt of partnerTypes) {
        const partners = availableItems.filter((i) => {
          if (i._id.toString() === item._id.toString()) return false;
          return detectCategoryType(i).categoryType === pt;
        }).slice(0, 3);
        availablePartners.push(...partners.map((p) => ({ id: p._id, name: p.name, categoryType: pt })));
      }
      if (availablePartners.length > 0) {
        pairingOpportunities.push({
          itemId: item._id,
          itemName: item.name,
          suggestedPartnerType: partnerTypes[0],
          availablePartners: availablePartners.slice(0, 5),
        });
      }
    }

    // Combo suggestions (~15% discount)
    const comboSuggestions = [];
    const seenComboPairs = new Set();
    for (const item of availableItems.slice(0, 20)) {
      const fgPairings = getFoodGraphPairings(item, availableItems, segment, 1);
      for (const partner of fgPairings) {
        const pairKey = [item._id.toString(), partner.menuItemId.toString()].sort().join('-');
        if (seenComboPairs.has(pairKey)) continue;
        seenComboPairs.add(pairKey);
        const sumPrice = (item.price || 0) + (partner.price || 0);
        if (sumPrice <= 0) continue;
        const discount = Math.round(sumPrice * 0.15);
        const suggestedComboPrice = sumPrice - discount;
        comboSuggestions.push({
          name: `${item.name} + ${partner.name}`,
          items: [
            { id: item._id, name: item.name, price: item.price },
            { id: partner.menuItemId, name: partner.name, price: partner.price },
          ],
          suggestedComboPrice,
          savings: discount,
        });
        if (comboSuggestions.length >= 5) break;
      }
      if (comboSuggestions.length >= 5) break;
    }

    const result = {
      mode,
      orderCount,
      categoryBalance: categoryBalanceArr,
      categoryGaps,
      pairingOpportunities: pairingOpportunities.slice(0, 15),
      comboSuggestions,
      priceGaps,
      aiSummary: null,
    };

    // AI summary (Growth+ with mood/AI feature)
    const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
    if (apiKey && hasPlanFeature(restaurant, 'mood')) {
      const budget = await checkAndIncrementBudget(restaurantId, restaurant?.plan?.tier || 'growth');
      if (budget.allowed) {
        try {
          const summaryPrompt = `Analyze this restaurant menu intelligence data and write a concise 2-3 sentence summary with actionable advice for the restaurant owner.
Mode: ${mode} (${orderCount} orders in 30 days)
Segment: ${segment || 'general'}
Categories: ${categoryBalanceArr.map((c) => `${c.categoryType}(${c.count})`).join(', ')}
Gaps: ${categoryGaps.map((g) => g.message).join('; ') || 'none'}
Price range: ₹${prices[0] || 0}–₹${prices[prices.length - 1] || 0}
Items with no pairings configured: ${pairingOpportunities.length}
Combo opportunities: ${comboSuggestions.length}`;

          const msg = await client.messages.create({
            max_tokens: 256,
            model: AI_MODELS.fast,
            messages: [{ role: 'user', content: summaryPrompt }],
          });
          result.aiSummary = msg.content?.[0]?.type === 'text' ? msg.content[0].text.trim() : null;
        } catch {
          // AI summary is optional
        }
      }
    }

    await setAICache(cacheKey, result, 86400);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function bulkSetExternalIds(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    const ops = updates
      .filter((u) => u && u.menuItemId)
      .map((u) => ({
        updateOne: {
          filter: { _id: u.menuItemId, restaurantId },
          update: {
            $set: {
              ...(u.swiggyItemId !== undefined && { 'externalIds.swiggyItemId': u.swiggyItemId || null }),
              ...(u.zomatoItemId !== undefined && { 'externalIds.zomatoItemId': u.zomatoItemId || null }),
            },
          },
        },
      }));
    if (ops.length === 0) return res.json({ updated: 0 });
    const result = await MenuItem.bulkWrite(ops);
    res.json({ updated: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}
