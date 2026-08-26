/**
 * buildOrderItems — turn raw cart lines into priced order items.
 *
 * Extracted verbatim from createManualOrder so that a Flash POS token round
 * ("continue order") prices items exactly like the punch that opened the token:
 * price variants, zone/AC markup, happy-hour price overrides, modifier
 * priceAdjust, build-your-combo lines and service-slot availability.
 *
 * Errors leave as `Object.assign(new Error(msg), { status })` — the pattern
 * orderReconcile.service.js already uses — so callers translate them at the
 * HTTP edge. Nothing in here touches req/res.
 */
import MenuItem from '../models/MenuItem.js';
import { resolveZonePrice, resolveModifierPriceAdjust } from '../utils/zonePrice.js';
import { optionAllowedForVariant } from '../utils/variantModifiers.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';
import { getActivePriceOverrides } from './offerPrice.service.js';
import { validateBuildYourComboLine, isBuildYourComboRequestLine } from './combo.service.js';
import { hasPlanFeature } from '../config/plans.js';

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object}  args
 * @param {object}  args.restaurant       Lean restaurant carrying settings + plan
 * @param {string}  args.restaurantId
 * @param {Array}   args.items            Raw request lines
 * @param {Array}   [args.menuItems]      Pre-fetched menu docs. Callers that already
 *                                        fetch the menu in parallel pass theirs so no
 *                                        extra round-trip is added to the punch path.
 * @param {string?} [args.zone]           'ac' | null — server-authoritative
 * @param {boolean} [args.allowUnavailable] Bogus/internal punches may use unavailable items
 * @returns {Promise<{ orderItems: Array, subtotal: number, prepTimes: Array }>}
 */
export async function buildOrderItems({
  restaurant,
  restaurantId,
  items,
  menuItems,
  zone = null,
  allowUnavailable = false,
  /** Staff id, stamped onto any open line so the trail survives with the item. */
  actorId = null,
}) {
  const lines = Array.isArray(items) ? items : [];
  const menuItemIds = lines.filter((i) => !isBuildYourComboRequestLine(i)).map((i) => i.menuItemId).filter(Boolean);

  const menu = menuItems ?? (menuItemIds.length
    ? await MenuItem.find({
        _id: { $in: menuItemIds },
        restaurantId,
        ...(allowUnavailable ? {} : { isAvailable: true }), // bogus/internal punch: allow unavailable items
      }).lean()
    : []);

  const menuMap = new Map(menu.map((m) => [m._id.toString(), m]));
  const currentSlotIds = getCurrentSlotIds(restaurant || {});

  const orderItems = [];
  let subtotal = 0;
  const prepTimes = [];

  if (lines.some(isBuildYourComboRequestLine)) {
    if (!hasPlanFeature(restaurant, 'buildYourCombo')) {
      throw err(403, 'Build-your-combo is not included in your plan');
    }
  }

  for (const line of lines.filter(isBuildYourComboRequestLine)) {
    const result = await validateBuildYourComboLine(restaurantId, { ...line, source: 'manual' });
    if (!result.valid) {
      throw err(400, result.error);
    }
    orderItems.push(result.orderItem);
    subtotal += result.orderItem.price * result.orderItem.quantity;
    prepTimes.push({ prepTime: result.prepTime });
  }

  // B4 — fetch active price-override offers once per request so the item loop
  // can accept a happy-hour price without an extra round-trip per line.
  const priceOverrides = await getActivePriceOverrides(restaurantId);

  const globalZoneCfg = restaurant?.settings?.zonePricing;

  const openItemsAllowed = restaurant?.flags?.openItems === true;

  for (const line of lines) {
    if (isBuildYourComboRequestLine(line)) continue;

    /**
     * Open item — a typed name and a typed price, no menu item behind it.
     *
     * Trusting a client price is safe HERE and nowhere else: every caller of
     * buildOrderItems is an authenticated staff punch, the flag is granted per
     * store, and the line is stamped isOpenItem so it can be audited and
     * reconciled. The unauthenticated diner endpoint rejects this shape outright
     * — see the menuItemId guard in createOrder.
     */
    if (!line.menuItemId && line.isOpenItem) {
      if (!openItemsAllowed) throw err(403, 'Open items are not enabled for this outlet.');
      const name = String(line.name || '').trim().slice(0, 120);
      if (!name) throw err(400, 'An open item needs a name.');
      const price = Number(line.price);
      // > 0, not >= 0: a zero-priced open line is either a slip or a giveaway
      // somebody is hiding. Comps belong in the discount flow, which is audited.
      if (!Number.isFinite(price) || price <= 0) throw err(400, 'An open item needs a price above zero.');
      const qty = Math.max(1, Math.min(99, Number(line.quantity) || 1));
      orderItems.push({
        menuItemId: null,
        isOpenItem: true,
        // A typed line has no fixed retail price to have baked GST into (that
        // is exactly why it needs reconciling into a real dish later) — so it
        // is exempt outright rather than inheriting the outlet's rate.
        taxExempt: true,
        name,
        price,
        quantity: qty,
        ...(actorId ? { openItemBy: String(actorId) } : {}),
        ...(line.instructions ? { instructions: String(line.instructions).trim().slice(0, 140) } : {}),
      });
      subtotal += price * qty;
      // No recipe, so nothing to prep-time and nothing to deduct from stock.
      // Inventory stays untouched until the item is reconciled into a real dish.
      prepTimes.push({ prepTime: 0 });
      continue;
    }

    const menuItem = menuMap.get(line.menuItemId?.toString());
    if (!menuItem || !line.quantity || line.quantity < 1) continue;
    if (!allowUnavailable && currentSlotIds.length > 0 && !currentSlotIds.some((sid) => isItemAvailableInSlot(menuItem, sid))) {
      throw err(400, 'One or more items are not available in the current service slot. Please check the menu.');
    }
    const qty = Number(line.quantity);

    // Resolve size row: matched priceVariant or item-level.
    const variantRow = line.variantKey
      ? (menuItem.priceVariants || []).find((v) => v.key === String(line.variantKey))
      : null;

    // Dual-path: legacy zone items (ac/non_ac priceVariants, no zonePricingMode) use
    // the selected variant price directly (no markup) — mirrors the display.
    const isLegacyZoneItem = menuItem.zonePricingMode == null
      && (menuItem.priceVariants || []).some((v) => v.key === 'ac' || v.key === 'non_ac');
    let price;
    if (isLegacyZoneItem) {
      // legacy: the client variantKey already selected the zone variant; use its price as-is (no markup)
      price = variantRow ? Number(variantRow.price) : Number(menuItem.price) || 0;
    } else {
      price = resolveZonePrice(variantRow || menuItem, {
        zone,
        mode: menuItem.zonePricingMode,
        globalZoneCfg,
      });
    }

    // B4: happy-hour override only reduces the price (discount semantics — matches display).
    const overridePrice = priceOverrides.get(String(menuItem._id));
    if (overridePrice !== undefined && overridePrice < price) {
      price = overridePrice;
    }

    let selectedModifiers = [];
    const rawModifiers = Array.isArray(line.selectedModifiers) ? line.selectedModifiers : [];
    const groups = menuItem.modifierGroups || [];
    for (const grp of groups) {
      const chosen = rawModifiers.filter((m) => String(m.modifierGroupId || m.groupId) === String(grp.id));
      for (const ch of chosen) {
        const opt = (grp.options || []).find((o) => String(o.id) === String(ch.optionId || ch.optionId));
        // A flavour that does not exist in the chosen size (#11). Same refusal as
        // the main punch path — dropping it silently sends a plain cup to the kitchen.
        if (opt && !optionAllowedForVariant(opt, line.variantKey)) {
          throw err(400, `${opt.label || 'That option'} is not available in ${variantRow?.label || 'this size'}`);
        }
        if (opt) {
          selectedModifiers.push({
            modifierGroupId: grp.id,
            optionId: opt.id,
            label: opt.label || ch.label,
            priceAdjust: resolveModifierPriceAdjust(opt, menuItem, zone, globalZoneCfg),
          });
        }
      }
    }
    const modifierTotal = selectedModifiers.reduce((s, m) => s + (Number(m.priceAdjust) || 0), 0);
    price += modifierTotal;
    const oi = {
      menuItemId: menuItem._id,
      name: menuItem.name,
      price,
      quantity: qty,
      instructions: line.instructions ? String(line.instructions).slice(0, 200) : undefined,
      variantKey: line.variantKey != null ? String(line.variantKey).slice(0, 50) : undefined,
      variantLabel: line.variantLabel != null ? String(line.variantLabel).slice(0, 100) : undefined,
      selectedModifiers: selectedModifiers.length ? selectedModifiers : undefined,
      courseOrder: (Number(line.courseOrder) >= 1 && Number(line.courseOrder) <= 5) ? Number(line.courseOrder) : (menuItem.courseOrder ?? 3),
      category: menuItem.category,
      taxExempt: menuItem.taxExempt === true,
      source: 'manual',
    };
    if (line.isCombo || menuItem.isCombo) oi.isCombo = true;
    if (line.comboTemplateId) oi.comboTemplateId = line.comboTemplateId;
    if (Array.isArray(line.comboSelections) && line.comboSelections.length > 0) {
      oi.comboSelections = line.comboSelections.map((s) => ({
        step: s.step,
        menuItemId: s.menuItemId,
        name: s.name,
        variantId: s.variantId,
      }));
    }
    orderItems.push(oi);
    subtotal += price * qty;
    prepTimes.push({ prepTime: menuItem.prepTime ?? 10 });
  }

  if (orderItems.length === 0) {
    // Name the culprit when the requested items were dropped for being unavailable — the bare
    // "No valid items" is confusing when the item looked orderable (e.g. a stale Fast POS grid).
    if (!allowUnavailable && menuItemIds.length) {
      const requested = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).select('name isAvailable').lean();
      const off = requested.filter((m) => m.isAvailable === false).map((m) => m.name);
      if (off.length) {
        const plural = off.length > 1;
        throw err(400, `${off.join(', ')} ${plural ? 'are' : 'is'} currently unavailable. Mark ${plural ? 'them' : 'it'} available to sell, or use a Bogus punch.`);
      }
    }
    throw err(400, 'No valid items');
  }

  return { orderItems, subtotal, prepTimes };
}
