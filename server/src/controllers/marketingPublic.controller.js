import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Customer, { normalizePhoneForLookup } from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import MarketingScan from '../models/MarketingScan.js';
import Voucher from '../models/Voucher.js';
import { hasPlanFeature } from '../config/plans.js';
import { issueVoucher } from '../services/voucher.service.js';

/** Load restaurant + gate on marketingKit. Returns doc or sends the error response (then returns null). */
async function loadKitRestaurant(req, res) {
  const restaurant = await Restaurant.findById(req.params.restaurantId)
    .select('name isSuspended plan settings.marketing address.area address.city')
    .lean();
  if (!restaurant) {
    res.status(404).json({ error: 'Restaurant not found' });
    return null;
  }
  if (restaurant.isSuspended) {
    res.status(403).json({ error: 'Restaurant unavailable' });
    return null;
  }
  if (!hasPlanFeature(restaurant, 'marketingKit')) {
    res.status(403).json({ error: 'Marketing Kit is not enabled for this restaurant' });
    return null;
  }
  return restaurant;
}

/** Upsert the captured customer; handles phone normalization + WhatsApp opt-in. Exported for reuse. */
export async function upsertMarketingCustomer(restaurantId, { phone, name, whatsappOptIn }) {
  const normalized = normalizePhoneForLookup(String(phone || ''));
  if (!normalized || normalized.length < 10) return null;
  const now = new Date();
  const update = { $set: { lastSeenAt: now }, $setOnInsert: { phone: normalized, firstSeenAt: now } };
  if (name && String(name).trim()) update.$set.name = String(name).trim().slice(0, 80);
  const customer = await Customer.findOneAndUpdate(
    { restaurantId, phone: normalized },
    update,
    { new: true, upsert: true }
  );
  if (whatsappOptIn === true) {
    await WhatsappOptIn.findOneAndUpdate(
      { restaurantId, phone: normalized },
      { $set: { status: 'in', source: 'marketing_kit' } },
      { upsert: true }
    );
  }
  return customer;
}

export async function getMarketingConfig(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    return res.json({
      restaurantId: restaurant._id,
      name: restaurant.name,
      instagramHandle: m.instagramHandle || '',
      followRewardEnabled: m.followRewardEnabled !== false && !!m.instagramHandle,
      followRewardText: m.followRewardText || '',
      todaySpecial: m.todaySpecial?.text ? { text: m.todaySpecial.text, updatedAt: m.todaySpecial.updatedAt } : null,
    });
  } catch (err) {
    next(err);
  }
}

export async function recordScan(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { phone, name, surface, ref, whatsappOptIn } = req.body || {};
    if (!['review', 'menu'].includes(surface)) {
      return res.status(400).json({ error: 'surface must be review or menu' });
    }
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name, whatsappOptIn });
    await MarketingScan.create({
      restaurantId: restaurant._id,
      customerId: customer?._id,
      phone: customer?.phone || '',
      surface,
      ref: ref ? String(ref).trim().slice(0, 20) : '',
    });
    return res.json({ ok: true, customerId: customer?._id || null });
  } catch (err) {
    next(err);
  }
}

export async function claimFollowReward(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    if (m.followRewardEnabled === false || !m.instagramHandle) {
      return res.status(400).json({ error: 'Follow reward is not available' });
    }
    const { phone, name } = req.body || {};
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name });
    if (!customer) return res.status(400).json({ error: 'Valid phone required' });
    const voucher = await issueVoucher({
      restaurantId: restaurant._id,
      phone: customer.phone,
      customerId: customer._id,
      source: 'follow',
      rewardText: m.followRewardText || 'Follower reward — show at the counter',
    });
    return res.status(201).json({ code: voucher.code, rewardText: voucher.rewardText, expiresAt: voucher.expiresAt });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: 'Already claimed' });
    next(err);
  }
}

export async function listVouchers(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const normalized = normalizePhoneForLookup(String(req.query.phone || ''));
    if (!normalized) return res.status(400).json({ error: 'phone required' });
    const vouchers = await Voucher.find({ restaurantId: restaurant._id, phone: normalized, status: 'active' })
      .sort({ createdAt: -1 })
      .select('code rewardText source status expiresAt')
      .lean();
    return res.json({ vouchers });
  } catch (err) {
    next(err);
  }
}
