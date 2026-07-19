import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Customer, { normalizePhoneForLookup } from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import MarketingScan from '../models/MarketingScan.js';
import MarketingReview from '../models/MarketingReview.js';
import MenuItem from '../models/MenuItem.js';
import Voucher from '../models/Voucher.js';
import { hasPlanFeature } from '../config/plans.js';
import { issueVoucher } from '../services/voucher.service.js';
import { generateReviewVariants, generateShayariVariant } from '../services/marketingReview.service.js';
import { getGoogleSnapshot } from '../services/places.service.js';
import MarketingEvent from '../models/MarketingEvent.js';
import CateringLead from '../models/CateringLead.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';
import { PLATFORM_INSTANCE_KEY } from '../services/whatsapp/instanceKey.js';
import { createNotification } from '../services/notification.service.js';

export async function getEvent(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const event = await MarketingEvent.findOne({ _id: req.params.eventId, restaurantId: restaurant._id })
      .select('title eventDate details status rsvps')
      .lean();
    if (!event) return res.status(404).json({ error: 'Event not found' });
    return res.json({
      restaurantName: restaurant.name,
      title: event.title,
      eventDate: event.eventDate,
      details: event.details,
      going: (event.rsvps || []).reduce((s, r) => s + (r.people || 1), 0),
    });
  } catch (err) {
    next(err);
  }
}

export async function rsvpEvent(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { name, phone, people } = req.body || {};
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name, whatsappOptIn: true });
    if (!customer) return res.status(400).json({ error: 'Valid phone required' });
    const count = Math.max(1, Math.min(20, parseInt(people, 10) || 1));
    const event = await MarketingEvent.findOne({ _id: req.params.eventId, restaurantId: restaurant._id });
    if (!event) return res.status(404).json({ error: 'Event not found' });
    const existing = event.rsvps.find((r) => r.phone === customer.phone);
    if (existing) {
      existing.people = count;
      existing.name = customer.name || existing.name;
    } else {
      event.rsvps.push({ name: customer.name || '', phone: customer.phone, people: count });
    }
    await event.save();
    return res.status(201).json({ ok: true, going: event.rsvps.reduce((s, r) => s + (r.people || 1), 0) });
  } catch (err) {
    next(err);
  }
}

export async function cateringLead(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { name, phone, people, eventDate, note } = req.body || {};
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name });
    if (!customer) return res.status(400).json({ error: 'Valid phone required' });
    const lead = await CateringLead.create({
      restaurantId: restaurant._id,
      name: customer.name || '',
      phone: customer.phone,
      people: people ? Math.max(1, Math.min(5000, parseInt(people, 10) || 0)) || undefined : undefined,
      eventDate: eventDate ? new Date(eventDate) : undefined,
      note: note ? String(note).trim().slice(0, 500) : '',
    });
    // In-app notification (bell) so the lead is never missed even if WhatsApp is down.
    createNotification(req.app.get('io'), {
      restaurantId: restaurant._id,
      type: 'marketing_lead',
      title: `New party enquiry — ${lead.name || 'Someone'}`,
      body: `${lead.phone}${lead.people ? ` · ~${lead.people} people` : ''}${lead.note ? ` · "${lead.note}"` : ''} — WhatsApp them while it's hot.`,
      severity: 'high',
      refId: lead._id,
      deepLink: '/marketing-kit/campaigns?tab=leads',
      meta: { phone: lead.phone, name: lead.name, people: lead.people },
    }).catch(() => {});

    // Best-effort instant ping to the owner via the platform number.
    const ownerRestaurant = await Restaurant.findById(restaurant._id).select('name owner.phone').lean();
    if (ownerRestaurant?.owner?.phone) {
      whatsappGateway
        .whatsappSend({
          instanceKey: PLATFORM_INSTANCE_KEY,
          restaurantId: restaurant._id,
          to: ownerRestaurant.owner.phone,
          kind: 'text',
          payload: {
            text: `*New bulk-order enquiry at ${ownerRestaurant.name}*\n${lead.name || 'Someone'} · ${lead.phone}${lead.people ? ` · ~${lead.people} people` : ''}${lead.note ? `\n"${lead.note}"` : ''}\nCall them while it's hot!`,
          },
        })
        .catch(() => {});
    }
    return res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}
import { checkAndIncrementBudget } from '../services/claudeBudget.js';

/** IST calendar-day key 'YYYY-MM-DD' (same convention as cron.service getTodayYmdIST). */
export function ymdIST(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** Test seam — route tests swap the generator so they never call Claude. */
let _generate = generateReviewVariants;
export function _setGenerateForTests(fn) {
  _generate = fn || generateReviewVariants;
}
let _generateShayari = generateShayariVariant;
export function _setShayariGenForTests(fn) {
  _generateShayari = fn || generateShayariVariant;
}

/** "Likhwa do shayari mein" — rewrite an existing review capture as a couplet. */
export async function shayariReview(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const doc = await MarketingReview.findOne({ _id: req.params.reviewId, restaurantId: restaurant._id }).lean();
    if (!doc) return res.status(404).json({ error: 'Review not found' });
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    try {
      const shayari = await _generateShayari({
        restaurantName: restaurant.name,
        aspects: doc.aspects,
        dishNames: (doc.dishes || []).map((d) => d.name),
        freeText: doc.freeText,
      });
      await MarketingReview.updateOne({ _id: doc._id }, { $push: { variants: shayari } });
      return res.json({ shayari });
    } catch (aiErr) {
      console.error('[marketing] shayari failed:', aiErr.message);
      return res.status(503).json({ error: 'Shayar is busy, please try again' });
    }
  } catch (err) {
    next(err);
  }
}

/** Load restaurant + gate on marketingKit. Returns doc or sends the error response (then returns null). */
async function loadKitRestaurant(req, res) {
  const restaurant = await Restaurant.findById(req.params.restaurantId)
    .select('name isSuspended plan settings.marketing city')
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
      menuTheme: m.menuTheme || 'lively',
      menuAccent: m.menuAccent || '',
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

    // Scratch-card tier roll: 5% jackpot, 25% lucky — only for tiers the owner configured.
    const tiers = m.scratchTiers || {};
    const roll = Math.random();
    let tier = 'common';
    let rewardText = m.followRewardText || 'Follower reward — show at the counter';
    if (tiers.jackpotText && roll < 0.05) {
      tier = 'jackpot';
      rewardText = tiers.jackpotText;
    } else if (tiers.luckyText && roll < 0.3) {
      tier = 'lucky';
      rewardText = tiers.luckyText;
    }

    const voucher = await issueVoucher({
      restaurantId: restaurant._id,
      phone: customer.phone,
      customerId: customer._id,
      source: 'follow',
      tier,
      rewardText,
      expiresInDays: m.followRewardExpiryDays || 30,
    });
    return res.status(201).json({
      code: voucher.code,
      rewardText: voucher.rewardText,
      tier,
      expiresAt: voucher.expiresAt,
    });
  } catch (err) {
    if (err.status === 409) {
      // Hand back the voucher they already claimed so the PWA can show its code + reward.
      const v = err.voucher;
      return res.status(409).json({
        error: 'Already claimed',
        alreadyClaimed: true,
        code: v?.code || null,
        rewardText: v?.rewardText || null,
        tier: v?.tier || 'common',
        expiresAt: v?.expiresAt || null,
        redeemed: v?.status === 'redeemed',
      });
    }
    next(err);
  }
}

const VALID_ASPECTS = ['ambience', 'food', 'service'];

export async function generateReview(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    const { aspects, dishIds, freeText, phone, name, whatsappOptIn } = req.body || {};

    const cleanAspects = Array.isArray(aspects) ? aspects.filter((a) => VALID_ASPECTS.includes(a)) : [];
    if (!cleanAspects.length) {
      return res.status(400).json({ error: 'Pick at least one of ambience, food, service' });
    }

    const today = ymdIST();
    const generatedToday = await MarketingReview.countDocuments({ restaurantId: restaurant._id, ymdIST: today });
    const reviewDailyCap = m.reviewDailyCap ?? 200;
    if (generatedToday >= reviewDailyCap) {
      return res.status(429).json({ error: 'Daily review limit reached, please try tomorrow' });
    }
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) {
      return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    }

    let dishes = [];
    if (Array.isArray(dishIds) && dishIds.length) {
      const validIds = dishIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, 5);
      const items = await MenuItem.find({ _id: { $in: validIds }, restaurantId: restaurant._id })
        .select('name')
        .lean();
      dishes = items.map((it) => ({ menuItemId: it._id, name: it.name }));
    }

    const recentDocs = await MarketingReview.find({ restaurantId: restaurant._id })
      .sort({ createdAt: -1 })
      .limit(30)
      .select('variants selectedText')
      .lean();
    const recentTexts = recentDocs.flatMap((d) => (d.selectedText ? [d.selectedText] : d.variants?.slice(0, 1) || []));

    /** Real-review style anchors (spec anti-spam §2) — from the linked FinderRestaurant's Google snapshot. */
    let styleAnchors = [];
    try {
      const snapshot = await getGoogleSnapshot(restaurant);
      styleAnchors = (snapshot?.recentReviews || []).map((r) => r.text).filter(Boolean).slice(0, 6);
    } catch (_) { /* anchors are best-effort */ }

    let variants;
    try {
      variants = await _generate({
        restaurantName: restaurant.name,
        area: restaurant.city || '',
        aspects: cleanAspects,
        dishNames: dishes.map((d) => d.name),
        freeText: freeText ? String(freeText).trim().slice(0, 300) : '',
        recentTexts,
        styleAnchors,
      });
    } catch (aiErr) {
      console.error('[marketing] review generation failed:', aiErr.message);
      return res.status(503).json({ error: 'Review writer is busy, please try again' });
    }

    const googleUrl = m.googleReviewUrl || '';
    const offeredToday = await MarketingReview.countDocuments({
      restaurantId: restaurant._id,
      ymdIST: today,
      googleOffered: true,
    });
    const dailyGoogleTarget = m.dailyGoogleTarget ?? 8;
    const offerGoogle = !!googleUrl && offeredToday < dailyGoogleTarget;

    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name, whatsappOptIn });
    const doc = await MarketingReview.create({
      restaurantId: restaurant._id,
      customerId: customer?._id,
      name: customer?.name || (name ? String(name).trim().slice(0, 80) : ''),
      phone: customer?.phone || '',
      aspects: cleanAspects,
      dishes,
      freeText: freeText ? String(freeText).trim().slice(0, 300) : '',
      variants,
      googleOffered: offerGoogle,
      ymdIST: today,
    });

    return res.json({
      reviewId: doc._id,
      customerId: customer?._id || null,
      variants,
      offerGoogle,
      googleReviewUrl: offerGoogle ? googleUrl : null,
      instagramHandle: m.instagramHandle || '',
    });
  } catch (err) {
    next(err);
  }
}

export async function submitReview(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { selectedText, googleClicked } = req.body || {};
    const update = {};
    if (selectedText != null) update.selectedText = String(selectedText).trim().slice(0, 1200);
    if (googleClicked === true) update.googleClicked = true;
    if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to update' });
    const doc = await MarketingReview.findOneAndUpdate(
      { _id: req.params.reviewId, restaurantId: restaurant._id },
      { $set: update },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: 'Review not found' });
    return res.json({ ok: true });
  } catch (err) {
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
