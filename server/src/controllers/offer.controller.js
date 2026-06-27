import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import { assertRestaurantAccess } from '../middleware/auth.middleware.js';
import { isOfferLiveNow } from '../services/offerTiming.js';
import { clearPriceOverrideCache } from '../services/offerPrice.service.js';

export async function listOffers(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { activeOnly } = req.query;
    const query = { restaurantId };
    if (activeOnly === 'true') {
      const now = new Date();
      query.isActive = true;
      query.startAt = { $lte: now };
      query.endAt = { $gte: now };
    }
    let offers = await Offer.find(query).sort({ startAt: -1 }).lean();
    // If activeOnly, additionally filter out offers whose dailyWindow/days excludes right now
    if (activeOnly === 'true') {
      const now = new Date();
      offers = offers.filter((o) => isOfferLiveNow(o, now));
    }
    res.json({ offers });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function createOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt, maxUses, comboItems, comboPrice, priceOverrides, dailyWindow, days } = req.body;

    if (!label || !type || !startAt || !endAt) {
      return res.status(400).json({ error: 'label, type, startAt, endAt required' });
    }
    if (!['percentage', 'fixed', 'combo', 'price_override'].includes(type)) {
      return res.status(400).json({ error: 'type must be percentage, fixed, combo, or price_override' });
    }

    const offerData = {
      restaurantId,
      label: String(label).trim().slice(0, 200),
      type,
      minOrderAmount: minOrderAmount != null ? Number(minOrderAmount) : undefined,
      code: code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined,
      itemIds: Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined,
      startAt: new Date(startAt),
      endAt: new Date(endAt),
      isActive: true,
      maxUses: maxUses != null ? Math.max(0, Number(maxUses)) : undefined,
    };

    if (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null)) {
      offerData.dailyWindow = { start: Number(dailyWindow.start), end: Number(dailyWindow.end) };
    }
    if (Array.isArray(days) && days.length) {
      offerData.days = days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    }

    if (type === 'price_override') {
      if (!Array.isArray(priceOverrides) || priceOverrides.length === 0) {
        return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
      }
      for (const entry of priceOverrides) {
        if (!entry.itemId) {
          return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
        }
        const np = Number(entry.newPrice);
        if (!Number.isFinite(np) || np < 0) {
          return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
        }
      }
      offerData.priceOverrides = priceOverrides.map((e) => ({
        itemId:   e.itemId,
        newPrice: Number(e.newPrice),
      }));
    } else if (type === 'combo') {
      if (!Array.isArray(comboItems) || comboItems.length < 2 || comboItems.length > 6) {
        return res.status(400).json({ error: 'combo requires 2–6 comboItems' });
      }
      if (comboPrice == null || Number(comboPrice) <= 0) {
        return res.status(400).json({ error: 'comboPrice required and must be > 0' });
      }
      const itemObjIds = comboItems.map((ci) => ci.itemId);
      const menuItems = await MenuItem.find({ _id: { $in: itemObjIds }, restaurantId }).select('_id name price').lean();
      if (menuItems.length !== new Set(itemObjIds.map(String)).size) {
        return res.status(400).json({ error: 'All comboItems must belong to this restaurant' });
      }
      const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
      let sumIndividual = 0;
      const resolvedComboItems = comboItems.map((ci) => {
        const m = byId.get(ci.itemId.toString?.() ?? ci.itemId);
        const qty = Math.max(1, parseInt(ci.qty, 10) || 1);
        sumIndividual += (m?.price ?? 0) * qty;
        return { itemId: ci.itemId, qty, name: m?.name ?? ci.name ?? '' };
      });
      if (Number(comboPrice) >= sumIndividual) {
        return res.status(400).json({ error: `comboPrice must be less than sum of individual prices (₹${sumIndividual})` });
      }
      offerData.comboItems = resolvedComboItems;
      offerData.comboPrice = Number(comboPrice);
      offerData.value = sumIndividual - Number(comboPrice);
    } else {
      if (value == null || Number.isNaN(Number(value))) {
        return res.status(400).json({ error: 'value required for percentage/fixed offers' });
      }
      if (type === 'percentage' && (value < 0 || value > 100)) {
        return res.status(400).json({ error: 'percentage value must be 0–100' });
      }
      if (type === 'fixed' && value < 0) {
        return res.status(400).json({ error: 'fixed value must be >= 0' });
      }
      offerData.value = Number(value);
    }

    const offer = await Offer.create(offerData);
    if (offer.type === 'price_override') clearPriceOverrideCache();
    res.status(201).json(offer);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function updateOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { offerId } = req.params;
    const offer = await Offer.findOne({ _id: offerId, restaurantId });
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt, isActive, maxUses, comboItems, comboPrice, priceOverrides, dailyWindow, days } = req.body;
    if (label !== undefined) offer.label = String(label).trim().slice(0, 200);
    if (type !== undefined) {
      if (!['percentage', 'fixed', 'combo', 'price_override'].includes(type)) {
        return res.status(400).json({ error: 'type must be percentage, fixed, combo, or price_override' });
      }
      offer.type = type;
    }
    if (offer.type === 'price_override') {
      if (priceOverrides !== undefined) {
        if (!Array.isArray(priceOverrides) || priceOverrides.length === 0) {
          return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
        }
        for (const entry of priceOverrides) {
          if (!entry.itemId) {
            return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
          }
          const np = Number(entry.newPrice);
          if (!Number.isFinite(np) || np < 0) {
            return res.status(400).json({ error: 'Price override needs at least one dish with a new price' });
          }
        }
        offer.priceOverrides = priceOverrides.map((e) => ({
          itemId:   e.itemId,
          newPrice: Number(e.newPrice),
        }));
      }
    } else if (offer.type === 'combo') {
      if (comboItems !== undefined) {
        if (!Array.isArray(comboItems) || comboItems.length < 2 || comboItems.length > 6) {
          return res.status(400).json({ error: 'combo requires 2–6 comboItems' });
        }
        const itemObjIds = comboItems.map((ci) => ci.itemId);
        const menuItems = await MenuItem.find({ _id: { $in: itemObjIds }, restaurantId }).select('_id name price').lean();
        if (menuItems.length !== new Set(itemObjIds.map(String)).size) {
          return res.status(400).json({ error: 'All comboItems must belong to this restaurant' });
        }
        const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
        offer.comboItems = comboItems.map((ci) => {
          const m = byId.get(ci.itemId.toString?.() ?? ci.itemId);
          return { itemId: ci.itemId, qty: Math.max(1, parseInt(ci.qty, 10) || 1), name: m?.name ?? ci.name ?? '' };
        });
      }
      if (comboPrice !== undefined) {
        offer.comboPrice = Number(comboPrice);
      }
      if (offer.comboItems?.length && offer.comboPrice != null) {
        const menuItems = await MenuItem.find({
          _id: { $in: offer.comboItems.map((ci) => ci.itemId) }, restaurantId,
        }).select('_id price').lean();
        const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
        const sumIndividual = offer.comboItems.reduce((s, ci) => s + (byId.get(ci.itemId.toString())?.price ?? 0) * (ci.qty || 1), 0);
        if (offer.comboPrice >= sumIndividual) {
          return res.status(400).json({ error: `comboPrice must be less than sum of individual prices (₹${sumIndividual})` });
        }
        offer.value = sumIndividual - offer.comboPrice;
      }
    } else {
      if (value !== undefined) {
        const v = Number(value);
        if (offer.type === 'percentage' && (v < 0 || v > 100)) {
          return res.status(400).json({ error: 'percentage value must be 0–100' });
        }
        if (offer.type === 'fixed' && v < 0) {
          return res.status(400).json({ error: 'fixed value must be >= 0' });
        }
        offer.value = v;
      }
    }
    if (minOrderAmount !== undefined) offer.minOrderAmount = minOrderAmount != null ? Number(minOrderAmount) : undefined;
    if (code !== undefined) offer.code = code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined;
    if (itemIds !== undefined) offer.itemIds = Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined;
    if (startAt !== undefined) offer.startAt = new Date(startAt);
    if (endAt !== undefined) offer.endAt = new Date(endAt);
    if (isActive !== undefined) offer.isActive = !!isActive;
    if (maxUses !== undefined) offer.maxUses = maxUses != null ? Math.max(0, Number(maxUses)) : undefined;
    if (dailyWindow !== undefined) {
      offer.dailyWindow = (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null))
        ? { start: Number(dailyWindow.start), end: Number(dailyWindow.end) }
        : undefined;
    }
    if (days !== undefined) {
      offer.days = (Array.isArray(days) && days.length)
        ? days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : undefined;
    }
    await offer.save();
    if (offer.type === 'price_override') clearPriceOverrideCache();
    res.json(offer);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function deleteOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { offerId } = req.params;
    const deleted = await Offer.findOneAndDelete({ _id: offerId, restaurantId });
    if (!deleted) return res.status(404).json({ error: 'Offer not found' });
    if (deleted.type === 'price_override') clearPriceOverrideCache();
    res.status(204).send();
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}
