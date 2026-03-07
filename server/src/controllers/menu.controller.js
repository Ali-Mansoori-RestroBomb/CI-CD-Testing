import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';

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
    const items = await MenuItem.find(filter).sort({ category: 1, sortOrder: 1 });
    res.json(items);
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
    out.push({ key, label, price });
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
    const item = await MenuItem.create({
      restaurantId,
      category: String(category).trim(),
      name: String(name).trim(),
      description: description ? String(description).trim() : undefined,
      price: Number(price),
      priceVariants: priceVariants || undefined,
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
    });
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
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { $set: filtered },
      { new: true, runValidators: true }
    );
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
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

function parseIsVeg(val) {
  if (val == null || val === '') return true;
  const v = String(val).trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'veg') return true;
  if (v === 'no' || v === 'false' || v === '0' || v === 'non-veg' || v === 'nonveg') return false;
  return true;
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
      const name = (row.name ?? row.item ?? '').trim();
      const category = (row.category ?? '').trim();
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
      const description = (row.description ?? '').trim() || undefined;
      const isVeg = parseIsVeg(row.isveg ?? row.is_veg ?? row.veg);
      const spiceLevel = spiceLevels.includes((row.spicelevel ?? row.spice_level ?? '').toLowerCase())
        ? (row.spicelevel ?? row.spice_level).toLowerCase()
        : 'none';
      const prepTime = Math.max(0, Number(row.preptime ?? row.prep_time ?? 10) || 10);
      const sortOrder = Number(row.sortorder ?? row.sort_order ?? 0) || 0;

      let priceVariants = undefined;
      const priceAc = row.price_ac != null && row.price_ac !== '' ? Number(row.price_ac) : null;
      const priceNonAc = row.price_non_ac != null && row.price_non_ac !== '' ? Number(row.price_non_ac) : null;
      if (!Number.isNaN(priceAc) && priceAc >= 0 && !Number.isNaN(priceNonAc) && priceNonAc >= 0) {
        priceVariants = [
          { key: 'non_ac', label: 'Non-AC', price: priceNonAc },
          { key: 'ac', label: 'AC', price: priceAc },
        ];
      } else if (!Number.isNaN(priceAc) && priceAc >= 0) {
        priceVariants = [{ key: 'ac', label: 'AC', price: priceAc }];
        if (price !== priceAc) priceVariants.unshift({ key: 'default', label: 'Default', price });
      }

      const payload = {
        restaurantId,
        category,
        name,
        description,
        price: priceVariants?.length ? priceVariants[0].price : price,
        priceVariants: priceVariants || undefined,
        isVeg,
        spiceLevel,
        prepTime,
        sortOrder,
      };

      if (mode === 'merge') {
        const existing = await MenuItem.findOne({ restaurantId, name, category });
        if (existing) {
          await MenuItem.updateOne(
            { _id: existing._id },
            {
              $set: {
                description: payload.description,
                price: payload.price,
                priceVariants: payload.priceVariants || [],
                isVeg: payload.isVeg,
                spiceLevel: payload.spiceLevel,
                prepTime: payload.prepTime,
                sortOrder: payload.sortOrder,
              },
            }
          );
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

const CSV_TEMPLATE_HEADER = 'name,category,description,price,isVeg,spiceLevel,prepTime,sortOrder,price_non_ac,price_ac';
const CSV_TEMPLATE_ROW = 'Paneer Tikka,Starters,Grilled cottage cheese,100,yes,mild,10,0,100,120';

export async function getCsvTemplate(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const csv = `${CSV_TEMPLATE_HEADER}\n${CSV_TEMPLATE_ROW}\n`;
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
