import Offer from '../models/Offer.js';
import { assertRestaurantAccess } from '../middleware/auth.middleware.js';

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
    const offers = await Offer.find(query).sort({ startAt: -1 }).lean();
    res.json({ offers });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function createOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt } = req.body;
    if (!label || !type || (value == null || Number.isNaN(Number(value))) || !startAt || !endAt) {
      return res.status(400).json({
        error: 'label, type, value, startAt, endAt required',
      });
    }
    if (!['percentage', 'fixed'].includes(type)) {
      return res.status(400).json({ error: 'type must be percentage or fixed' });
    }
    if (type === 'percentage' && (value < 0 || value > 100)) {
      return res.status(400).json({ error: 'percentage value must be 0–100' });
    }
    if (type === 'fixed' && value < 0) {
      return res.status(400).json({ error: 'fixed value must be >= 0' });
    }
    const offer = await Offer.create({
      restaurantId,
      label: String(label).trim().slice(0, 200),
      type,
      value: Number(value),
      minOrderAmount: minOrderAmount != null ? Number(minOrderAmount) : undefined,
      code: code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined,
      itemIds: Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined,
      startAt: new Date(startAt),
      endAt: new Date(endAt),
      isActive: true,
    });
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
    const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt, isActive } = req.body;
    if (label !== undefined) offer.label = String(label).trim().slice(0, 200);
    if (type !== undefined) {
      if (!['percentage', 'fixed'].includes(type)) {
        return res.status(400).json({ error: 'type must be percentage or fixed' });
      }
      offer.type = type;
    }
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
    if (minOrderAmount !== undefined) offer.minOrderAmount = minOrderAmount != null ? Number(minOrderAmount) : undefined;
    if (code !== undefined) offer.code = code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined;
    if (itemIds !== undefined) offer.itemIds = Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined;
    if (startAt !== undefined) offer.startAt = new Date(startAt);
    if (endAt !== undefined) offer.endAt = new Date(endAt);
    if (isActive !== undefined) offer.isActive = !!isActive;
    await offer.save();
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
    res.status(204).send();
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}
