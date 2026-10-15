import mongoose from 'mongoose';
import { orderCategories } from '../utils/categoryOrder.js';
import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { deleteAICacheByPattern } from '../services/aiCache.service.js';
import { validateComboItems, calculateComboSavings, recalculateComboSavingsForItem } from '../services/combo.service.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';
import DynoStockChange from '../models/DynoStockChange.js';
import { getActivePriceOverrides } from '../services/offerPrice.service.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';
import { getOrComputeReport } from '../services/menuIntelligenceReport.service.js';
import MenuIntelligenceReport from '../models/MenuIntelligenceReport.js';
import { isInventoryV2 } from '../services/v2/stockRouter.js';
import { normalizeServiceTypes, deriveTakeawayOnly } from '../utils/serviceTypes.js';
import { prerenderMenuInBackground, prerenderDishesInBackground } from '../services/voice/draft/prerender.instance.js';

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
    // Items + active price-overrides are independent → fetch in parallel.
    // .lean() so we can attach computed fields (offerPrice) without touching stored docs.
    const [items, overrides] = await Promise.all([
      MenuItem.find(filter).sort({ category: 1, sortOrder: 1 }).lean(),
      getActivePriceOverrides(restaurantId),
    ]);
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
    // Honour the owner's arrangement (settings.categoryOrder), falling back to
    // alphabetical. Serves both /menu/categories (Menu manager) and
    // /menu/order-categories (Take order), so arranging once in the POS carries
    // across every restaurant-facing surface.
    //
    // Both routes are staff-authenticated; the customer PWA has its own ordering
    // and is deliberately unaffected.
    const restaurant = await Restaurant.findById(restaurantId).select('settings.categoryOrder').lean();
    res.json(orderCategories(categories, restaurant?.settings?.categoryOrder));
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


/** Sanitize owner-curated upsell links: valid ids, deduped, self excluded, max 6. */
export function normalizeUpsellItemIds(raw, selfId = null) {
  if (!Array.isArray(raw)) return undefined;
  const out = [];
  for (const v of raw) {
    const id = String(v ?? '').trim();
    if (!/^[0-9a-fA-F]{24}$/.test(id)) continue;
    if (selfId && String(selfId) === id) continue;
    if (!out.includes(id)) out.push(id);
    if (out.length >= 6) break;
  }
  return out;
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
        const zp = (Array.isArray(o?.zonePrices) ? o.zonePrices : [])
          .filter((z) => z && z.zone === 'ac' && Number.isFinite(Number(z.price)) && Number(z.price) >= 0)
          .map((z) => ({ zone: 'ac', price: Number(z.price) }));
        if (zp.length) opt.zonePrices = zp;
        const pid = o?.preparationId;
        if (pid && mongoose.Types.ObjectId.isValid(String(pid))) {
          opt.preparationId = pid;
        }
        // Sizes this option is offered in (#11). Empty = every size, so it is
        // stored only when the owner actually narrowed it.
        const vk = (Array.isArray(o?.variantKeys) ? o.variantKeys : [])
          .map((k) => String(k ?? '').trim())
          .filter(Boolean);
        if (vk.length) opt.variantKeys = [...new Set(vk)];
        // Size-specific stock draw. A row without a real ingredient is dropped
        // rather than stored half-filled — it would deduct nothing while
        // looking configured on screen.
        const vl = (Array.isArray(o?.variantLinks) ? o.variantLinks : [])
          .filter((l) => l && String(l.variantKey ?? '').trim()
            && mongoose.Types.ObjectId.isValid(String(l.ingredientId)))
          .map((l) => ({
            variantKey: String(l.variantKey).trim(),
            ingredientId: l.ingredientId,
            quantity: Number(l.quantity) || 0,
            unit: String(l.unit ?? '').trim() || 'piece',
          }));
        if (vl.length) opt.variantLinks = vl;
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
    const stCreate = normalizeServiceTypes(req.body.serviceTypes);
    if (!stCreate.ok) return res.status(400).json({ error: stCreate.error });
    const serviceTypes = stCreate.action === 'set' ? stCreate.value : undefined;
    const item = await MenuItem.create({
      restaurantId,
      category: String(category).trim(),
      name: String(name).trim(),
      description: description ? String(description).trim() : undefined,
      price: Number(price),
      priceVariants: priceVariants || undefined,
      modifierGroups: modifierGroups || undefined,
      upsellItemIds: (() => { const u = normalizeUpsellItemIds(req.body.upsellItemIds); return u && u.length ? u : undefined; })(),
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
      // Packaged goods sold at a printed MRP (bottled soft drinks, mineral water)
      // already carry tax at the source, so adding the outlet's GST on top charges
      // the customer twice. The field, the snapshot onto the order line and the
      // whole billing path for it have existed since the beginning — but it was
      // absent from createItem and from updateItem's allowlist, so an owner had no
      // way to set it and exactly one item in the field ever had it, set by hand in
      // the database.
      taxExempt: req.body.taxExempt === true,
      // Derived, never taken from the request — serviceTypes is the truth.
      serviceTypes,
      takeawayOnly: deriveTakeawayOnly(serviceTypes),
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
    MenuIntelligenceReport.deleteOne({ restaurantId }).catch(() => {});
    // Chotu (F5): a new dish is said instantly the first time, not after a Bulbul wait.
    prerenderDishesInBackground(restaurantId, [item]);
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
      // takeawayOnly is NOT here — it is derived from serviceTypes below.
      // Accepting it from the request would let the two disagree.
      'isManualBestseller',
      'taxExempt',
      'isLimitedTime',
      'limitedUntil',
      'availableInSlots',
      'sortOrder',
      'priceVariants',
      'modifierGroups',
      'upsellItemIds',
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
    if (filtered.upsellItemIds !== undefined) {
      filtered.upsellItemIds = normalizeUpsellItemIds(filtered.upsellItemIds, itemId) ?? [];
    }
    if (filtered.zonePrices !== undefined) {
      filtered.zonePrices = normalizeZonePrices(filtered.zonePrices) ?? [];
    }
    // serviceTypes is not in `allowed` because it needs three outcomes, not two:
    // leave alone, clear, or set. The allow-list loop only knows about "present".
    const stUpdate = normalizeServiceTypes(updates.serviceTypes);
    if (!stUpdate.ok) return res.status(400).json({ error: stUpdate.error });

    const unset = {};
    if (stUpdate.action === 'set') {
      filtered.serviceTypes = stUpdate.value;
      filtered.takeawayOnly = deriveTakeawayOnly(stUpdate.value);
    } else if (stUpdate.action === 'clear') {
      // $unset, not $set: undefined — Mongoose drops an undefined value from
      // $set, so the old restriction would silently survive.
      unset.serviceTypes = 1;
      filtered.takeawayOnly = false;
    }

    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      Object.keys(unset).length ? { $set: filtered, $unset: unset } : { $set: filtered },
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
    MenuIntelligenceReport.deleteOne({ restaurantId }).catch(() => {});
    if (filtered.name !== undefined || filtered.priceVariants !== undefined) {
      prerenderDishesInBackground(restaurantId, [item]); // Chotu (F5): a renamed dish or a new size
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
}

/**
 * "Reset all stock" — the manual twin of the midnight cron's resetDailyStock.
 *
 * Same force-set, same two-owners bug, and per outlet a WIDER blast radius: the
 * cron skips dishes with no dailyStock, this does not, so it reaches every
 * tracked dish including ones an owner took off the menu by hand. So it carries
 * the same v2 exclusion. Today the endpoint has no caller anywhere in the
 * monorepo, which is the only thing protecting a cut-over outlet from it — and
 * Slice 5 is the slice that reworks the menu screens and could wire a button to
 * it, so the guard lands before the protection goes.
 *
 * Answers with a readable no-op rather than a silent success: a caller firing
 * this at a v2 outlet gets modifiedCount 0 and a reason it can show, instead of
 * a 200 that looks like the reset ran.
 */
export async function resetAllStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await isInventoryV2(restaurantId)) {
      return res.json({ modifiedCount: 0, skipped: true, reason: 'inventory_v2' });
    }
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
    MenuIntelligenceReport.deleteOne({ restaurantId }).catch(() => {});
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

    if (created || updated) prerenderMenuInBackground(restaurantId); // Chotu (F5)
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
    const refresh = req.query.refresh === 'true';
    if (refresh && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can refresh menu intelligence.' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('segment settings.upsell plan.tier plan.isActive').lean();
    if (refresh) {
      const budget = await checkAndIncrementBudget(restaurantId, restaurant?.plan?.tier || 'growth');
      if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' });
    }
    const { payload } = await getOrComputeReport(restaurantId, restaurant || {}, { refresh });
    res.json(payload);
  } catch (err) {
    next(err);
  }
}

export async function applyMenuPairing(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { triggerItemId, suggestItemId } = req.body || {};
    if (!triggerItemId || !suggestItemId || String(triggerItemId) === String(suggestItemId)) {
      return res.status(400).json({ error: 'triggerItemId and suggestItemId are required and must differ' });
    }
    const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: [triggerItemId, suggestItemId] } });
    if (count !== 2) return res.status(400).json({ error: 'Both items must belong to this restaurant' });
    // Idempotent: only push if the pair isn't already configured.
    const exists = await Restaurant.findOne({ _id: restaurantId, 'settings.upsell.customPairings': { $elemMatch: { triggerItemId, suggestItemId } } }).select('_id').lean();
    if (!exists) {
      await Restaurant.updateOne({ _id: restaurantId }, { $push: { 'settings.upsell.customPairings': { triggerItemId, suggestItemId } } });
    }
    // Intentionally does NOT invalidate the intelligence report: the report payload
    // doesn't depend on customPairings, so recomputing (a fresh Sonnet call) would be pure waste.
    res.json({ ok: true, pairing: { triggerItemId, suggestItemId } });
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
