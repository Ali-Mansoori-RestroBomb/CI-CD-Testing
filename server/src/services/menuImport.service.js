import MenuItem from '../models/MenuItem.js';
import { normalizeAllergens } from '../utils/dishInfo.js';

export function parseBool(val, defaultValue = false) {
  if (val == null || val === '') return defaultValue;
  const v = String(val).trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'y') return true;
  if (v === 'no' || v === 'false' || v === '0' || v === 'n') return false;
  return defaultValue;
}

export function parseIsVeg(val) {
  if (val == null || val === '') return true;
  const v = String(val).trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'veg') return true;
  if (v === 'no' || v === 'false' || v === '0' || v === 'non-veg' || v === 'nonveg') return false;
  return true;
}

export function getRowVal(row, ...keys) {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

const SPICE_LEVELS = ['none', 'mild', 'medium', 'hot'];

// `null >= 0` is true, so the old `!Number.isNaN(x) && x >= 0` accepted a
// missing column as a price and built null-priced variants for every
// plain row — which MenuItem then refused.
const isPrice = (n) => n != null && !Number.isNaN(n) && n >= 0;

/** Map one CSV-ish row to a MenuItem payload. Returns { payload } or { error }. */
export function buildMenuItemPayload(row, restaurantId) {
  const spiceLevels = SPICE_LEVELS;
  const name = getRowVal(row, 'name', 'item') || (row.name ?? row.item ?? '').trim();
  const category = getRowVal(row, 'category') || (row.category ?? '').trim();
  const priceVal = row.price ?? row.price_non_ac ?? '';
  const price = Number(priceVal);
  if (!name || !category) {
    return { error: 'name and category required' };
  }
  if (Number.isNaN(price) || price < 0) {
    return { error: 'valid price required' };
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

  const priceAc = row.price_ac != null && row.price_ac !== '' ? Number(row.price_ac) : null;
  const priceNonAc = row.price_non_ac != null && row.price_non_ac !== '' ? Number(row.price_non_ac) : null;
  const priceSmall = row.price_small != null && row.price_small !== '' ? Number(row.price_small) : null;
  const priceMedium = row.price_medium != null && row.price_medium !== '' ? Number(row.price_medium) : null;
  const priceLarge = row.price_large != null && row.price_large !== '' ? Number(row.price_large) : null;

  let priceVariants;
  let explicitVariantType;
  if (Array.isArray(row.priceVariants) && row.priceVariants.length >= 2) {
    // Only the photo commit sends an array here (CSV cells are strings), so this
    // branch can be strict: no 'undefined' key/label, no ₹0 size price.
    const named = (x) => typeof x === 'string' && x.trim() !== '';
    if (row.priceVariants.some((v) => !v || !named(v.key) || !named(v.label))) return { error: 'variant key and label required' };
    priceVariants = row.priceVariants.map((v) => ({ key: v.key.trim(), label: v.label.trim(), price: Number(v.price) }));
    if (priceVariants.some((v) => !isPrice(v.price) || v.price <= 0)) return { error: 'valid price required' };
    explicitVariantType = 'portion';
  } else {
    if (isPrice(priceAc) && isPrice(priceNonAc)) {
      priceVariants = [
        { key: 'non_ac', label: 'Non-AC', price: priceNonAc },
        { key: 'ac', label: 'AC', price: priceAc },
      ];
    } else if (isPrice(priceSmall) && isPrice(priceMedium) && isPrice(priceLarge)) {
      priceVariants = [
        { key: 'small', label: 'Small', price: priceSmall },
        { key: 'medium', label: 'Medium', price: priceMedium },
        { key: 'large', label: 'Large', price: priceLarge },
      ];
    } else if (isPrice(priceAc)) {
      priceVariants = [{ key: 'ac', label: 'AC', price: priceAc }];
      if (price !== priceAc) priceVariants.unshift({ key: 'default', label: 'Default', price });
    }
  }

  const ingredients = getRowVal(row, 'ingredients') || undefined;
  const allergensRaw = getRowVal(row, 'allergens');
  const allergensList = allergensRaw ? normalizeAllergens(allergensRaw) : [];
  const allergens = allergensList.length ? allergensList : undefined;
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
    variantType: explicitVariantType ?? (priceVariants?.length === 3 ? 'portion' : priceVariants?.length === 2 && priceVariants.some((v) => v.key === 'ac') ? 'zone' : undefined),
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
  return { payload };
}

/** The $set applied when a merge import hits an existing item. */
export function buildMergeUpdate(payload, existing) {
  return {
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
}

/**
 * The $set for a photo-extraction update (spec #56). A photo row knows only name,
 * category, price(s), description and veg — so it may write only price, priceVariants,
 * variantType, isVeg and a non-empty description. Everything else the owner set up
 * (spice, prep time, station, stock, specials…) is left alone.
 *
 * Price and variants never diverge: a plain-priced row leaves an item that has size
 * prices untouched (the review screen warns `existing_variants_kept`); a row with
 * variants replaces them and sets price to the first one, as create does.
 */
export function buildPhotoMergeUpdate(payload, existing) {
  const update = { isVeg: payload.isVeg };
  if (payload.description) update.description = payload.description;
  if (payload.priceVariants?.length) {
    update.price = payload.priceVariants[0].price;
    update.priceVariants = payload.priceVariants;
    update.variantType = payload.variantType;
  } else if (!existing.priceVariants?.length) {
    update.price = payload.price;
  }
  return update;
}

export async function upsertMenuItemPayloads(restaurantId, entries, { mode = 'merge', importId = null, originKind = null, mergeUpdate = buildMergeUpdate } = {}) {
  let created = 0;
  let updated = 0;
  const createdIds = [];
  const updatedSnapshots = [];

  for (const { payload, matchId } of entries) {
    if (mode === 'merge') {
      const existing = matchId
        ? await MenuItem.findOne({ _id: matchId, restaurantId })
        : await MenuItem.findOne({ restaurantId, name: payload.name, category: payload.category });
      if (existing) {
        const update = mergeUpdate(payload, existing);
        const current = existing.toObject();
        const before = Object.fromEntries(Object.keys(update).map((k) => [k, current[k] ?? null]));
        await MenuItem.updateOne({ _id: existing._id }, { $set: update });
        updatedSnapshots.push({ menuItemId: existing._id, before });
        updated++;
        continue;
      }
    }
    const doc = importId
      ? { ...payload, dataOrigin: { kind: originKind, importId, importedAt: new Date() } }
      : payload;
    const item = await MenuItem.create(doc);
    createdIds.push(item._id);
    created++;
  }
  return { created, updated, createdIds, updatedSnapshots };
}
