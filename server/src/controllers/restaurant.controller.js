import Restaurant from '../models/Restaurant.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { hasPlanFeature } from '../config/plans.js';
import { sendPushForMarketing, isPushConfigured } from '../services/push.service.js';

export async function getMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    res.json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function patchMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const updates = {};
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.logo !== undefined) updates.logo = req.body.logo;
    if (req.body.city !== undefined) updates.city = req.body.city;
    if (req.body.address !== undefined) updates.address = req.body.address;
    if (req.body.addressLine2 !== undefined) updates.addressLine2 = req.body.addressLine2;
    if (req.body.state !== undefined) updates.state = req.body.state;
    if (req.body.stateCode !== undefined) updates.stateCode = req.body.stateCode;
    if (req.body.pincode !== undefined) updates.pincode = req.body.pincode;
    if (req.body.gstin !== undefined) updates.gstin = req.body.gstin;
    if (req.body.legalName !== undefined) updates.legalName = req.body.legalName;
    if (req.body.slug !== undefined) {
      const raw = req.body.slug != null ? String(req.body.slug).trim() : '';
      const baseSlug = raw ? slugify(raw) : null;
      if (baseSlug) {
        updates.slug = await ensureUniqueSlug(baseSlug, restaurantId);
      }
    }
    if (req.body.settings && typeof req.body.settings === 'object') {
      const current = await Restaurant.findById(restaurantId).select('settings plan.tier').lean();
      updates.settings = { ...(current?.settings || {}), ...req.body.settings };
      if (updates.settings.deliveryEnabled === true && !hasPlanFeature(current, 'delivery')) {
        updates.settings.deliveryEnabled = false;
      }
    }
    const restaurant = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $set: updates },
      { new: true, runValidators: true }
    ).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    res.json(restaurant);
  } catch (err) {
    next(err);
  }
}

export async function testPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    console.log(`[test-print] Restaurant ${restaurantId} requested test print`);
    res.json({ success: true, message: 'Test print requested' });
  } catch (err) {
    next(err);
  }
}

export async function sendMarketingPush(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const { title, body } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'title required' });
    }
    if (!isPushConfigured()) {
      return res.status(503).json({ error: 'Push notifications not configured' });
    }
    await sendPushForMarketing(restaurantId, String(title).trim().slice(0, 100), (body && String(body).trim().slice(0, 200)) || '');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
