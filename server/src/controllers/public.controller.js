import bcrypt from 'bcryptjs';
import { toCategoryIconMap } from '../utils/categoryIcons.js';
import { hashOwnerToken, verifyOwnerToken } from '../utils/ownerToken.js';
import crypto from 'crypto';
import client, { AI_MODELS } from '../services/claudeClient.js';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';
import { emitToBoards } from '../sockets/rooms.js';
import { isDrinkingWater } from '../utils/drinkingWater.js';
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import Order from '../models/Order.js';
import { isValidPhone } from '../utils/phone.js';
import Review from '../models/Review.js';
import Complaint from '../models/Complaint.js';
import Lead from '../models/Lead.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import UpsellEvent from '../models/UpsellEvent.js';
import PushEvent from '../models/PushEvent.js';
import Customer, { normalizePhoneForLookup } from '../models/Customer.js';
import { getLearnedAvgDiningMinutes, upsertOpenSession } from './order.controller.js';
import { attributeOrderToCustomer } from '../services/customerContact.service.js';
import { computeWaitEstimatesSmart, getSmartAvgDining } from '../services/waitlistEngine.js';
import { waitRange } from '../utils/waitRange.js';
import { emitWaitlistUpdate, emitWaitlistEntryStatus } from '../sockets/order.socket.js';
import {
  saveSubscription as savePushSubscriptionToDb,
  saveMarketingSubscription,
  isPushConfigured,
} from '../services/push.service.js';
import { touchSessionActivityById } from '../services/tableSessionActivity.service.js';
import { getPlanFeatures, hasPlanFeature } from '../config/plans.js';
import { getPublicPaymentConfig } from '../services/payment.service.js';
import {
  createGroup,
  getCart,
  setCart,
  getCartWithMeta,
  joinGroup as joinGroupService,
  leaveGroup as leaveGroupService,
  groupExists,
  getGroupRestaurantId,
} from '../services/groupCart.service.js';
import { filterMenuForAI, getMenuHash } from '../utils/menuForAI.js';
import { getBestsellerOrderCounts } from '../utils/bestsellerCounts.js';
import {
  PRD_MOODS,
  MOOD_LABELS,
  buildMenuPromptLines,
  generateSuggestionsForMood,
} from '../services/moodPresets.service.js';
import { getAICache, setAICache } from '../services/aiCache.service.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';
import { brain } from '../services/brainClient.js';
import { checkAndIncrementBrainBudget } from '../services/brainBudget.js';
import mongoose from 'mongoose';
import { heuristicChatResponse, heuristicMoodSuggestions, intelligentChatFallback } from '../services/heuristicRecommend.service.js';
import { getTopPairings, getCheckoutSuggestions } from '../services/cooccurrence.service.js';
import { computeSessionBill, sanitizeOrdersForCustomer } from '../services/sessionBill.service.js';
import { getFoodGraphPairings, getFoodGraphCheckoutSuggestions } from '../services/foodGraph.service.js';
import { getSegmentPrompt } from '../services/segmentPrompt.service.js';
import { geocodePinCode as geocodePinCodeService } from '../services/pincode.service.js';
import { createNotification } from '../services/notification.service.js';
import { validateDeliverability } from '../services/delivery.service.js';
import { getCounterQueuePosition } from '../services/queuePosition.service.js';
import { getOrCreateCounterTable } from '../services/qr.service.js';
import { isRestaurantOpen, nextOpenTime } from '../utils/operatingHours.js';
import { resolveAppliedOffer } from '../services/offer.service.js';
import { getActivePriceOverrides } from '../services/offerPrice.service.js';
import { isOfferLiveNow } from '../services/offerTiming.js';
import { getActiveComboOffers } from '../services/comboCache.service.js';
import { buildMenuOffers, APPLYABLE_OFFER_TYPES } from '../services/menuOffers.service.js';
import { getSiteStats as getSiteStatsCached } from '../services/siteStats.service.js';
import { upsellOn } from '../utils/upsellSurface.js';

const moodRateLimit = new Map();
const MOOD_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MOOD_RATE_LIMIT_MAX = Math.max(10, parseInt(process.env.RATE_LIMIT_MOOD_MAX, 10) || 40);

const AI_MOOD_CACHE_TTL_SECONDS = Number(process.env.AI_MOOD_CACHE_TTL_SECONDS) || 86400;
const AI_MOOD_CUSTOM_CACHE_TTL_SECONDS = Number(process.env.AI_MOOD_CUSTOM_CACHE_TTL_SECONDS) || 7200;

const MAX_LENGTHS = {
  customerName: 100,
  customerPhone: 20,
  instructions: 200,
  offerCode: 50,
  moodText: 150,
  menuChatMessage: 500,
  complaintDescription: 2000,
  complaintPhotoUrl: 512,
  complaintPhotosMax: 5,
};
function truncate(val, max) {
  if (val == null) return '';
  return String(val).trim().slice(0, max);
}

const HOURLY_COUNT_CACHE_TTL_MS = 5 * 60 * 1000;
const hourlyCountCache = new Map();

function hourlyCountCacheKey(restaurantId, triggerItemIds) {
  const sorted = [...(Array.isArray(triggerItemIds) ? triggerItemIds : [triggerItemIds])].map((id) => id?.toString?.() ?? id).filter(Boolean).sort();
  return `hourly:${restaurantId}:${sorted.join(',')}`;
}

/**
 * For orders in the last 60 minutes that contain at least one trigger item,
 * return a map: suggestedItemId -> count of such orders that also contain that suggested item.
 * Caches the full map per (restaurantId, triggerIds) and returns only requested suggestedIds.
 */
async function getHourlyOrderCounts(restaurantId, triggerItemIds, suggestedItemIds) {
  const triggerStrs = [...(Array.isArray(triggerItemIds) ? triggerItemIds : [triggerItemIds])].map((id) => id?.toString?.() ?? id).filter(Boolean);
  if (!triggerStrs.length) return new Map();
  const suggestedStrs = suggestedItemIds?.length
    ? [...new Set(suggestedItemIds.map((id) => id?.toString?.() ?? id).filter(Boolean))]
    : [];
  const key = hourlyCountCacheKey(restaurantId, triggerStrs);
  let fullMap = null;
  const cached = hourlyCountCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    fullMap = cached.data;
  } else {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const pipeline = [
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: oneHourAgo } } },
      { $unwind: '$items' },
      { $group: { _id: '$_id', itemIds: { $addToSet: { $toString: '$items.menuItemId' } } } },
      triggerStrs.length === 1
        ? { $match: { $expr: { $in: [triggerStrs[0], '$itemIds'] } } }
        : { $match: { $expr: { $gt: [{ $size: { $setIntersection: ['$itemIds', triggerStrs] } }, 0] } } },
      { $unwind: '$itemIds' },
      { $group: { _id: '$itemIds', orderCountLastHour: { $sum: 1 } } },
    ];
    const raw = await Order.aggregate(pipeline).exec();
    fullMap = new Map(raw.map((r) => [r._id, r.orderCountLastHour]));
    hourlyCountCache.set(key, { data: fullMap, expiresAt: Date.now() + HOURLY_COUNT_CACHE_TTL_MS });
  }
  if (suggestedStrs.length === 0) return fullMap;
  const result = new Map();
  for (const id of suggestedStrs) {
    const count = fullMap.get(id);
    if (count != null) result.set(id, count);
  }
  return result;
}

/**
 * Sum of quantities sold per menuItemId in last 7 days (served/delivered).
 */
async function getWeekCounts(restaurantId, suggestedItemIds) {
  if (!suggestedItemIds?.length) return new Map();
  const suggestedStrs = [...new Set(suggestedItemIds.map((id) => id?.toString?.() ?? id).filter(Boolean))];
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const pipeline = [
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(restaurantId),
        status: { $in: ['served', 'delivered'] },
        createdAt: { $gte: sevenDaysAgo },
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.menuItemId': { $in: suggestedStrs.map((id) => new mongoose.Types.ObjectId(id)) } } },
    { $group: { _id: { $toString: '$items.menuItemId' }, weekCount: { $sum: '$items.quantity' } } },
  ];
  const raw = await Order.aggregate(pipeline).exec();
  return new Map(raw.map((r) => [r._id, r.weekCount]));
}

function computePairingStrength(orderCountLastHour, weekCount, coCount, pushSlowMovers) {
  if (orderCountLastHour >= 3 && coCount >= 3) return 'popular';
  if (weekCount > 10 && orderCountLastHour >= 1) return 'trending';
  if (weekCount <= 2 && pushSlowMovers !== false) return 'slow_mover';
  return 'chef_pick';
}

const BESTSELLERS_CACHE_TTL_MS = 5 * 60 * 1000;
const bestsellersCache = new Map();

export async function getBestsellers(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const now = Date.now();
    const cached = bestsellersCache.get(restaurantId);
    if (cached && cached.expiresAt > now) {
      return res.json(cached.data);
    }
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const pipeline = [
      {
        $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          status: { $in: ['served', 'delivered'] },
          createdAt: { $gte: thirtyDaysAgo },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.menuItemId',
          orderCount: { $sum: '$items.quantity' },
        },
      },
      { $sort: { orderCount: -1 } },
      { $limit: 100 },
      {
        $lookup: {
          from: 'menuitems',
          localField: '_id',
          foreignField: '_id',
          as: 'item',
        },
      },
      { $unwind: '$item' },
      { $match: { 'item.isAvailable': { $ne: false } } },
      {
        $project: {
          menuItemId: '$_id',
          name: '$item.name',
          price: '$item.price',
          imageUrl: '$item.imageUrl',
          category: '$item.category',
          isVeg: '$item.isVeg',
          avgRating: '$item.avgRating',
          orderCount: 1,
          _id: 0,
        },
      },
    ];
    // Water is never a bestseller. Bottled water is the most-ordered line at many
    // outlets because nearly every table adds one, so it took the top slot and, in
    // its category, the per-category winner. Dropped HERE — before the top-10 and
    // the per-category pick — so the next real dish takes its place rather than
    // leaving a gap. This list feeds every bestseller surface in the PWA (strip,
    // badge, "Selling fast", smart bar, kiosk curated), so one filter covers all.
    // See utils/drinkingWater.js for why it is an allow-list, not includes('water').
    const raw = (await Order.aggregate(pipeline)).filter((r) => !isDrinkingWater(r.name));
    const byId = new Map();
    const byCategory = new Map();
    raw.forEach((r) => {
      const id = (r.menuItemId?.toString?.() ?? r.menuItemId) ?? '';
      const cat = (r.category || '').trim() || '__uncategorized__';
      const entry = {
        menuItemId: id,
        name: r.name,
        price: r.price,
        imageUrl: r.imageUrl,
        category: r.category,
        isVeg: r.isVeg,
        avgRating: r.avgRating ?? 0,
        orderCount: r.orderCount ?? 0,
      };
      byId.set(id, entry);
      const existing = byCategory.get(cat);
      if (!existing || (r.orderCount ?? 0) > (existing.orderCount ?? 0)) {
        byCategory.set(cat, entry);
      }
    });
    const topGlobal = raw.slice(0, 10).map((r) => byId.get((r.menuItemId?.toString?.() ?? r.menuItemId) ?? '')).filter(Boolean);
    const perCategoryWinners = [...byCategory.values()];
    const seenIds = new Set(topGlobal.map((b) => b.menuItemId));
    perCategoryWinners.forEach((e) => {
      if (e.menuItemId && !seenIds.has(e.menuItemId)) {
        seenIds.add(e.menuItemId);
        topGlobal.push(e);
      }
    });
    let bestsellers = topGlobal;

    if (bestsellers.length < 5) {
      const usedIds = new Set(bestsellers.map((b) => b.menuItemId));
      const manualItems = await MenuItem.find({
        restaurantId,
        isManualBestseller: true,
        isAvailable: { $ne: false },
      }).select('_id name price imageUrl category isVeg avgRating').lean();
      for (const m of manualItems) {
        const id = m._id.toString();
        if (usedIds.has(id)) continue;
        // Same rule for an owner's hand-pin. None of the 46 water items on prod is
        // pinned today; this keeps "never" true if one ever is.
        if (isDrinkingWater(m.name)) continue;
        usedIds.add(id);
        bestsellers.unshift({
          menuItemId: id,
          name: m.name,
          price: m.price,
          imageUrl: m.imageUrl,
          category: m.category,
          isVeg: m.isVeg,
          avgRating: m.avgRating ?? 0,
          orderCount: 0,
        });
      }
    }

    const data = { bestsellers };
    bestsellersCache.set(restaurantId, { data, expiresAt: now + BESTSELLERS_CACHE_TTL_MS });
    res.json(data);
  } catch (err) {
    next(err);
  }
}

const MENU_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const menuSearchCache = new Map();

function categoryMatches(cat, keywords) {
  if (!cat || typeof cat !== 'string') return false;
  const c = cat.toLowerCase();
  return keywords.some((k) => c.includes(k));
}

export async function smartMenuSearch(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const q = (req.query?.q || '').trim().toLowerCase();
    const cartParam = req.query?.cart;
    const cartIds = typeof cartParam === 'string' && cartParam
      ? cartParam.split(',').map((id) => id.trim()).filter(Boolean)
      : [];
    const veg = (req.query?.veg || '').trim().toLowerCase();
    const validVeg = ['veg', 'non_veg', 'jain', 'vegan'].includes(veg) ? veg : null;

    const cacheKey = `${restaurantId}:${q}:${cartIds.join(',')}:${validVeg || 'all'}`;
    const now = Date.now();
    const cached = menuSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return res.json(cached.data);
    }

    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.upsell.priorityItemIds settings.timezone plan.tier')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const brainBudget = await checkAndIncrementBrainBudget(restaurantId, restaurant.plan?.tier || 'growth', 'brain');
    if (brainBudget.allowed) {
      const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
      const brainResult = await brain.search({
        restaurant_id: restaurantId,
        query: q,
        cart_item_ids: cartIds,
        dietary: validVeg ? [validVeg] : [],
        timezone: tz,
      });
      if (brainResult) {
        const data = {
          reply: brainResult.reply || '',
          suggestedItemIds: brainResult.suggestedItemIds || [],
          upsellItemIds: brainResult.upsellItemIds || [],
          tags: [],
        };
        menuSearchCache.set(cacheKey, { data, expiresAt: now + MENU_SEARCH_CACHE_TTL_MS });
        return res.json(data);
      }
    }

    const priorityIds = (restaurant.settings?.upsell?.priorityItemIds || [])
      .map((id) => (id && id.toString ? id.toString() : String(id)))
      .filter(Boolean);
    const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
    const currentMinutes = getCurrentMinutesInTz(tz);
    const isMorning = currentMinutes >= 5 * 60 && currentMinutes < 11 * 60;
    const isEvening = currentMinutes >= 17 * 60 || currentMinutes < 22 * 60;

    const [items, orderCountByItem] = await Promise.all([
      MenuItem.find({ restaurantId, isAvailable: { $ne: false } })
        .select('name description category price imageUrl isVeg isJain isVegan isTodaysSpecial avgRating')
        .lean(),
      getBestsellerOrderCounts(restaurantId),
    ]);

    let filtered = items.map((item) => ({
      ...item,
      _id: item._id?.toString?.() ?? item._id,
    }));
    if (validVeg === 'veg') {
      filtered = filtered.filter((i) => i.isVeg !== false);
    } else if (validVeg === 'non_veg') {
      filtered = filtered.filter((i) => i.isVeg === false);
    } else if (validVeg === 'jain') {
      filtered = filtered.filter((i) => i.isJain === true);
    } else if (validVeg === 'vegan') {
      filtered = filtered.filter((i) => i.isVegan === true);
    }

    const itemById = new Map(filtered.map((i) => [i._id, i]));
    const cartCategories = new Set();
    cartIds.forEach((id) => {
      const item = itemById.get(id);
      if (item?.category) cartCategories.add(item.category.toLowerCase());
    });

    const scored = filtered.map((item) => {
      let score = 0;
      const name = (item.name || '').toLowerCase();
      const desc = (item.description || '').toLowerCase();
      const cat = (item.category || '').toLowerCase();

      if (q) {
        if (name.startsWith(q)) score += 10;
        else if (name.includes(q)) score += 5;
        if (desc.includes(q)) score += 2;
      }

      if (orderCountByItem.has(item._id)) score += 3;
      if ((item.avgRating || 0) > 4.0) score += 2;
      if (priorityIds.includes(item._id)) score += 4;
      if (item.isTodaysSpecial) score += 3;

      if (isMorning && categoryMatches(item.category, ['breakfast', 'tea', 'coffee', 'beverage'])) score += 2;
      if (isEvening && categoryMatches(item.category, ['dessert', 'sweet', 'beverage', 'drink'])) score += 2;

      if (cartCategories.size > 0 && item.category && !cartCategories.has(cat)) score += 3;

      return { item, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const suggestedItemIds = scored.filter((s) => s.score > 0).slice(0, 10).map((s) => s.item._id);

    const suggestedSet = new Set(suggestedItemIds);
    const cartCategoryList = [...cartCategories];
    const hasStarters = cartCategoryList.some((c) =>
      ['starter', 'starters', 'appetizer', 'snack'].some((k) => c.includes(k))
    );
    const hasMains = cartCategoryList.some((c) =>
      ['main', 'mains', 'curry', 'biryani', 'rice', 'bread'].some((k) => c.includes(k))
    );

    let upsellCandidates = [];
    if (cartIds.length === 0) {
      upsellCandidates = filtered
        .filter((i) => orderCountByItem.has(i._id) || i.isTodaysSpecial)
        .sort((a, b) => (orderCountByItem.get(b._id) || 0) - (orderCountByItem.get(a._id) || 0))
        .slice(0, 8);
    } else if (hasStarters) {
      upsellCandidates = filtered.filter((i) => {
        const c = (i.category || '').toLowerCase();
        return c.includes('main') || c.includes('mains') || c.includes('curry') || c.includes('biryani') || c.includes('beverage') || c.includes('drink');
      });
    } else if (hasMains) {
      upsellCandidates = filtered.filter((i) => {
        const c = (i.category || '').toLowerCase();
        return c.includes('side') || c.includes('bread') || c.includes('naan') || c.includes('beverage') || c.includes('drink');
      });
    } else {
      upsellCandidates = filtered.filter((i) => orderCountByItem.has(i._id) || i.isTodaysSpecial);
    }
    priorityIds.forEach((id) => {
      const item = itemById.get(id);
      if (item && !upsellCandidates.some((c) => c._id === id)) upsellCandidates.unshift(item);
    });
    const upsellItemIds = upsellCandidates
      .filter((i) => !suggestedSet.has(i._id))
      .slice(0, 5)
      .map((i) => i._id);

    const firstCartCategory = cartCategoryList[0] || 'order';
    let reply;
    if (suggestedItemIds.length === 0) {
      reply = q ? `Hmm, I couldn't find anything for '${q}'. Try something else?` : "Type something to search the menu, or ask me what's good!";
    } else if (suggestedItemIds.length <= 3) {
      reply = q ? `I found a few options for '${q}' 👇` : "Here's what I'd suggest 👇";
    } else {
      reply = q ? `Here's what I'd suggest for '${q}' 🔍` : "Here's what I'd suggest 🔍";
    }
    if (cartIds.length > 0 && upsellItemIds.length > 0) {
      reply += `\n\nThese pair well with your ${firstCartCategory} →`;
    }

    const data = {
      reply,
      suggestedItemIds,
      upsellItemIds,
      tags: [],
    };
    menuSearchCache.set(cacheKey, { data, expiresAt: now + MENU_SEARCH_CACHE_TTL_MS });
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function resolveSlug(req, res, next) {
  try {
    const { slug } = req.params;
    if (!slug || !String(slug).trim()) {
      return res.status(400).json({ error: 'Slug required' });
    }
    const restaurant = await Restaurant.findOne({ slug: String(slug).trim().toLowerCase() })
      .select('_id name isSuspended')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    return res.json({ restaurantId: restaurant._id, name: restaurant.name });
  } catch (err) {
    next(err);
  }
}

export async function resolveTable(req, res, next) {
  try {
    const { token } = req.query;
    if (!token) {
      return res.status(400).json({ error: 'token required' });
    }
    const table = await Table.findOne({ qrToken: token, isActive: true }).populate(
      'restaurantId',
      'name isSuspended settings'
    );
    if (!table || !table.restaurantId) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const restaurant = table.restaurantId;
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    if (table.tableType !== 'counter' && restaurant.settings?.requireTableOccupancy === true && table.orderingEnabled !== true) {
      return res.status(403).json({
        error: 'TABLE_NOT_OCCUPIED',
        message: 'This table is not currently in use. Please ask a staff member to activate ordering for you.',
      });
    }
    res.json({
      tableId: table._id,
      tableNumber: table.tableNumber,
      restaurantId: table.restaurantId._id,
      restaurantName: restaurant.name,
      isAc: table.isAc === true,
      ...(table.tableType === 'counter' && { isCounter: true }),
      ...(table.tableType === 'room' && { roomService: { captainApprovalRequired: true } }),
    });
  } catch (err) {
    next(err);
  }
}

// How long after a settle a returning phone is still told "thanks for dining
// with us" instead of being handed a fresh session. See spec §7.5.
const POST_SETTLE_GOODBYE_WINDOW_MS = 30 * 60 * 1000;

export async function startTableSession(req, res, next) {
  try {
    const token = req.body?.token ?? req.query?.token;
    if (!token) {
      return res.status(400).json({ error: 'token required' });
    }
    const table = await Table.findOne({ qrToken: token, isActive: true }).populate(
      'restaurantId',
      'name isSuspended settings flags'
    );
    if (!table || !table.restaurantId) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const restaurant = table.restaurantId;
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    if (table.tableType === 'counter') {
      return res.status(200).json({
        started: true,
        sessionId: null,
        tableId: table._id,
        restaurantId: table.restaurantId._id,
        isCounter: true,
      });
    }
    if (restaurant.settings?.requireTableOccupancy === true && table.orderingEnabled !== true) {
      return res.status(403).json({
        error: 'TABLE_NOT_OCCUPIED',
        message: 'This table is not currently in use. Please ask a staff member to activate ordering for you.',
      });
    }
    const restaurantId = table.restaurantId._id;
    const tableId = table._id;
    // Post-settle goodbye (spec §7.5). The upsert below matches only an OPEN
    // session, so once a table is settled it matches nothing and a customer's
    // phone (reload, reopen, waking tab) would create a brand-new open session
    // and flip the table back to occupied with zero orders. Answer "closed"
    // instead, and create nothing.
    //
    // Why all four conditions, and why conditions 1 and 2 in particular:
    // `endedAt` is set by three things and two are identical in the data —
    // markBillDone (a real settle), closeSession (staff "clear this table":
    // same endedAt/closedBy/paid stamps) and the idle cron (closedBy
    // 'idle_timeout'). Over a measured fortnight, 75 sessions were genuine
    // post-settle re-occupies, but 213 order-less sessions were ended by a
    // person via closeSession and 115 by the idle cron. All 328 are a customer
    // who scanned, is STILL SITTING at the table and has not ordered yet — and
    // the idle cron ends precisely the session whose ownerToken that phone
    // holds. An endedAt-only rule would tell all of them "Thanks for dining
    // with us" the moment they came back to order. A session with nothing
    // bought was never settled; requiring a real order is the only signal that
    // separates a settle from a clear. Do NOT simplify this to an endedAt check.
    // Only when NOTHING is open on this table: the bug being fixed is a settled
    // table flipping back to occupied, which cannot happen to a table that
    // already has a live session — that phone should join it via the normal
    // path below. This also keeps a merge (absorbed session ended closedBy
    // 'merge', live successor carrying mergedTableIds) from earning a goodbye.
    // Do not replace with a startedAt sort; an absorbed session can start later
    // than the parent that absorbed it.
    if (
      restaurant.flags?.tableBillStates === true &&
      !(await TableSession.exists({ restaurantId, endedAt: null, $or: [{ tableId }, { mergedTableIds: tableId }] }))
    ) {
      const last = await TableSession.findOne({
        restaurantId,
        $or: [{ tableId }, { mergedTableIds: tableId }],
        // Selective: if the latest-ended session is outside the window, none is inside it.
        endedAt: { $gte: new Date(Date.now() - POST_SETTLE_GOODBYE_WINDOW_MS) },
      })
        .sort({ endedAt: -1 })
        .select('_id endedAt closedBy ownerTokenHash')
        .lean();
      // Cheap conditions first (1, 4); the order query only runs if they hold.
      if (
        last?.endedAt &&
        last.closedBy !== 'idle_timeout' &&
        Date.now() - new Date(last.endedAt).getTime() <= POST_SETTLE_GOODBYE_WINDOW_MS
      ) {
        const providedToken = req.body?.ownerToken;
        const providedSessionId = req.body?.sessionId;
        const claimed =
          (providedSessionId != null && String(providedSessionId) === String(last._id)) ||
          (!!providedToken && !!last.ownerTokenHash && (await verifyOwnerToken(providedToken, last.ownerTokenHash)));
        if (claimed && (await Order.exists({ sessionId: last._id, status: { $nin: ['cancelled', 'rejected'] } }))) {
          return res.status(200).json({
            started: false,
            closed: true,
            sessionId: last._id,
            tableId,
            restaurantId,
          });
        }
      }
    }
    // Generate ownerToken+hash before the upsert so we can include it in
    // $setOnInsert and detect whether we created vs found an existing session.
    const ownerToken = crypto.randomBytes(32).toString('hex');
    // PERF-032: sha256, not bcrypt — the token is 32 random bytes (see utils/ownerToken.js).
    const ownerTokenHash = hashOwnerToken(ownerToken);
    const now = new Date();
    // new:false returns the document BEFORE the update/insert.
    // null → we just created it (upsert fired); non-null → session already existed.
    const existingSession = await TableSession.findOneAndUpdate(
      { restaurantId, tableId, endedAt: null },
      {
        $setOnInsert: { restaurantId, tableId, startedAt: now, ownerTokenHash },
        $set: { lastActivityAt: now },
      },
      { upsert: true, new: false }
    );
    if (!existingSession) {
      // We just created a new session — fetch it to get its _id
      const session = await TableSession.findOne({ restaurantId, endedAt: null, $or: [{ tableId }, { mergedTableIds: tableId }] });
      return res.status(201).json({
        sessionId: session._id,
        tableId,
        restaurantId,
        started: true,
        ownerToken,
      });
    }
    // Session already existed — existingSession is the pre-update doc
    const session = existingSession;
    let isOwner = false;
    const providedToken = req.body?.ownerToken;
    if (providedToken && session.ownerTokenHash) {
      isOwner = await verifyOwnerToken(providedToken, session.ownerTokenHash);
    }
    return res.status(200).json({
      sessionId: session._id,
      tableId,
      restaurantId,
      started: false,
      isOwner,
    });
  } catch (err) {
    next(err);
  }
}

/** Recover session by phone: if this phone has an order in the active table session, issue a new ownerToken. */
export async function recoverSession(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { phone, tableToken } = req.body || {};
    if (!restaurantId || !tableToken || !phone?.trim()) {
      return res.status(400).json({ error: 'restaurantId, tableToken and phone required' });
    }
    const table = await Table.findOne({ qrToken: tableToken, restaurantId, isActive: true }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });
    const session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    });
    if (!session) return res.status(404).json({ error: 'No active session' });
    await touchSessionActivityById(session._id, session.restaurantId);
    const orders = await Order.find({
      restaurantId,
      sessionId: session._id,
      customerPhone: { $exists: true, $ne: '' },
    })
      .select('_id customerPhone')
      .lean();
    const normalizedInput = normalizePhoneForLookup(phone);
    const match = orders.find((o) => normalizePhoneForLookup(o.customerPhone || '') === normalizedInput);
    if (!match) {
      return res.json({
        sessionId: session._id,
        joined: true,
      });
    }
    const newOwnerToken = crypto.randomBytes(32).toString('hex');
    const newOwnerTokenHash = hashOwnerToken(newOwnerToken);
    await TableSession.findByIdAndUpdate(session._id, { ownerTokenHash: newOwnerTokenHash });
    return res.json({
      sessionId: session._id,
      ownerToken: newOwnerToken,
      recovered: true,
    });
  } catch (err) {
    next(err);
  }
}

/** Public: keep dine-in session alive while customer has PWA open (no order yet). */
export async function pingTableSession(req, res, next) {
  try {
    const token = req.body?.token ?? req.query?.token;
    if (!token) {
      return res.status(400).json({ error: 'token required' });
    }
    const table = await Table.findOne({ qrToken: token, isActive: true }).lean();
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const session = await TableSession.findOne({
      restaurantId: table.restaurantId,
      tableId: table._id,
      endedAt: null,
    })
      .select('_id')
      .lean();
    if (!session) {
      return res.status(404).json({ error: 'No active session' });
    }
    // The session was found BY table.restaurantId (it's projected to _id only).
    await touchSessionActivityById(session._id, table.restaurantId);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

import {
  parseTimeToMinutes,
  getCurrentMinutesInTz,
  getCurrentSlotIds,
  isItemAvailableInSlot,
} from '../utils/serviceSlots.js';

/** Find next slot (by start time) that includes this item. Returns { slotName, nextAvailableAt } or null. */
function getNextAvailableSlot(item, slots, currentMinutes, timezone) {
  const ids = item.availableInSlots;
  if (!ids || ids.length === 0) return null;
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const tz = timezone || 'Asia/Kolkata';
  const parsed = slots
    .filter((s) => ids.includes(s.id))
    .map((s) => ({ ...s, startMin: parseTimeToMinutes(s.startTime) }))
    .filter((s) => s.startMin != null)
    .sort((a, b) => a.startMin - b.startMin);
  for (const s of parsed) {
    if (s.startMin > currentMinutes) {
      const hours = Math.floor(s.startMin / 60);
      const mins = s.startMin % 60;
      const atStr = `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
      return { slotName: s.name, nextAvailableAt: atStr };
    }
  }
  const first = parsed[0];
  if (first) {
    const h = Math.floor(first.startMin / 60);
    const m = first.startMin % 60;
    return { slotName: first.name, nextAvailableAt: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
  }
  return null;
}

export async function getPublicMenu(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended plan.tier segment settings.deliveryEnabled settings.deliveryCharge settings.minOrderValue settings.gstRatePercent settings.charges settings.timezone settings.serviceSlots settings.takeawayEnabled settings.avgPrepMinutes settings.upsell.aggressiveness settings.upsell.maxSuggestionsPerOrder settings.upsell.enabled settings.upsell.surfaces settings.smartFeatures.upsell plan.featureOverrides.upsell settings.customerAnnouncement settings.operatingHours settings.zonePricing settings.pwaCustomerCapture settings.categoryOrder settings.hideUnavailableOnApp settings.selfOrderQr banners paymentConfig flags.offersOnMenu flags.compactMenuRows flags.categoryJumpBar flags.categoryIcons settings.categoryIcons flags.allergensNutrition flags.pwaOrderConfirm flags.pwaGeofence')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    const planFeatures = getPlanFeatures(restaurant);
    // This is the first request a customer's phone waits on after scanning the
    // table QR, so every avoided round-trip matters on a data connection. Items
    // and offers depend only on restaurantId (already known from req.params),
    // not on anything just read off `restaurant` — so they run in parallel
    // instead of one after the other.
    const now = new Date();
    const [items, liveOffers] = await Promise.all([
      MenuItem.find({ restaurantId })
        .sort({ category: 1, sortOrder: 1 })
        // zonePrices + zonePricingMode: the PWA's computeEffectivePrice branches on
        // item.zonePricingMode !== undefined to pick zone-aware resolution over the
        // legacy priceVariants ac/non_ac lookup. Omitted here, every item silently
        // fell back to legacy — and for an item with no priceVariants (Jalaram's
        // explicit-zone items have none) that resolves to the flat base price on
        // every table, AC or not. See publicMenuZonePricing.test.js.
        .select('name description price priceVariants zonePrices zonePricingMode modifierGroups variantType category isVeg isJain isVegan spiceLevel prepTime imageUrl isAvailable unavailableReason isTodaysSpecial isChefSpecial isLimitedTime limitedUntil availableInSlots courseOrder stationName allergens allergenNote nutrition')
        .lean(),
      // Date range is all Mongo can express; dailyWindow (happy hour) and days-of-week
      // are IST computations, so they are filtered in JS — exactly as offer.controller,
      // offerPrice.service, comboCache.service and resolveAppliedOffer already do. Until
      // this filter existed, a happy-hour offer was listed to the customer all day and
      // then refused at checkout. Applied for every store, flag or no flag.
      Offer.find({
        restaurantId,
        isActive: true,
        startAt: { $lte: now },
        endAt: { $gte: now },
      })
        // startAt/endAt are projected because isOfferLiveNow re-checks the date range
        // in JS; without them every offer reads as expired and the list comes back empty.
        .select('_id label type value minOrderAmount code comboItems comboPrice priceOverrides dailyWindow days startAt endAt')
        .lean()
        .then((offers) => offers.filter((o) => isOfferLiveNow(o, now))),
    ]);

    const currentSlotIds = getCurrentSlotIds(restaurant);
    const slots = restaurant?.settings?.serviceSlots || [];
    const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
    const currentMinutes = getCurrentMinutesInTz(tz);
    const itemsWithSlotInfo = items.map((item) => {
      const ltoExpired = item.isLimitedTime && item.limitedUntil && new Date(item.limitedUntil) < now;
      const slotOk = currentSlotIds.length === 0 || currentSlotIds.some((sid) => isItemAvailableInSlot(item, sid));
      const availableNow = !ltoExpired && slotOk && item.isAvailable !== false;
      const nextSlot = availableNow ? null : getNextAvailableSlot(item, slots, currentMinutes, tz);
      return {
        ...item,
        ...(ltoExpired && { isAvailable: false, unavailableReason: item.unavailableReason || 'Limited time ended' }),
        availableNow,
        ...(nextSlot && { nextAvailableSlot: nextSlot.slotName, nextAvailableAt: nextSlot.nextAvailableAt }),
      };
    });
    const activeBanners = (restaurant.banners || [])
      .filter(
        (b) =>
          (!b.startAt || new Date(b.startAt) <= now) &&
          (!b.endAt || new Date(b.endAt) >= now)
      )
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((b) => ({ title: b.title || '', imageUrl: b.imageUrl, link: b.link || '' }));

    const offersOnMenu = restaurant.flags?.offersOnMenu === true;

    // The cart's promo box can only honour percentage/fixed. A combo applied there
    // rejects the order when the cart is incomplete, and a price_override applies ₹0
    // because the discount is already in the dish price — both are shown as cards on
    // the menu instead (menuOffers below). Gated: an un-opted store keeps the old list.
    const activeOffersSafe = liveOffers
      .filter((o) => !offersOnMenu || APPLYABLE_OFFER_TYPES.includes(o.type))
      .map((o) => ({
        id: o._id.toString(),
        label: o.label,
        type: o.type,
        value: o.value,
        minOrderAmount: o.minOrderAmount ?? undefined,
        code: o.code ?? undefined,
      }));

    const [activeOrderCount, waitingCount] = await Promise.all([
      Order.countDocuments({ restaurantId, status: { $in: ['received', 'preparing', 'ready'] } }),
      hasPlanFeature(restaurant, 'waitlist')
        ? WaitlistEntry.countDocuments({ restaurantId, status: 'waiting' })
        : Promise.resolve(0),
    ]);
    const rush = activeOrderCount >= 5 || waitingCount >= 3;
    const isCafeOrCounter = restaurant.segment === 'cafe' || restaurant.segment === 'counter';
    const avgPrep = restaurant.settings?.avgPrepMinutes ?? 8;
    const queueInfo = isCafeOrCounter
      ? {
          queueLength: activeOrderCount,
          estimatedWaitMinutes: Math.min(30, Math.round((activeOrderCount * avgPrep) / 2)),
          isBusy: rush,
        }
      : null;

    // Include payment config for customer PWA (only public keys, never secrets)
    const paymentConfig = hasPlanFeature(restaurant, 'onlinePayments')
      ? getPublicPaymentConfig(restaurant)
      : { onlinePaymentsEnabled: false, dineInPaymentMode: 'post_pay', codEnabled: true, gateway: null, gatewayPublicKey: null };

    // Attach offerPrice (active price_override) per item — computed per response, never stored.
    // Cache approach: getActivePriceOverrides uses its own 60-second in-memory cache keyed by
    // restaurantId. The public menu has NO response-level cache of its own, so the overlay is
    // always applied fresh on each request. A newly-activated or expired override will show up
    // within at most 60 seconds (the override resolver's TTL), which is the spec's requirement.
    const priceOverrides = await getActivePriceOverrides(restaurantId);
    // A dish the outlet has switched off is hidden outright when they ask for
    // that (settings.hideUnavailableOnApp) — done HERE rather than in the app so
    // the list, the search, the category tabs, the combo builder and the
    // recommendations cannot disagree, and so an invisible dish cannot be
    // ordered either. Slot-limited dishes are untouched: see the model note.
    const shownItems = restaurant.settings?.hideUnavailableOnApp === true
      ? itemsWithSlotInfo.filter((i) => i.isAvailable !== false)
      : itemsWithSlotInfo;
    // Allergens, the "may contain" note and nutrition reach customers only with
    // flags.allergensNutrition on. Off, they are stripped here so a store that
    // has typed them in (or imported them) never shows them half-finished.
    const visibleItems = restaurant.flags?.allergensNutrition === true
      ? shownItems
      : shownItems.map(({ allergens: _a, allergenNote: _n, nutrition: _nu, ...rest }) => rest);
    const itemsOut = priceOverrides.size === 0
      ? visibleItems
      : visibleItems.map((item) => {
          const override = priceOverrides.get(String(item._id));
          return override !== undefined ? { ...item, offerPrice: override } : item;
        });

    // Display cards for the menu-page offers strip. Built from itemsOut so combo
    // maths sees the same offerPrice overlay the customer is looking at.
    const menuOffers = offersOnMenu
      ? buildMenuOffers(liveOffers, new Map(itemsOut.map((i) => [String(i._id), i])))
      : undefined;

    res.json({
      restaurantName: restaurant.name,
      items: itemsOut,
      // Zero-day stores (instant onboarding) go live before their menu exists.
      // Derived, not stored: the first item ends it with nothing to remember.
      menuPending: items.length === 0,
      banners: activeBanners,
      activeOffers: activeOffersSafe,
      ...(menuOffers ? { menuOffers } : {}),
      isOpen: isRestaurantOpen(restaurant),
      opensAt: nextOpenTime(restaurant),
      moodEnabled: planFeatures.mood === true,
      aiEnabled: planFeatures.mood === true,
      deliveryEnabled: restaurant.segment === 'cloud_kitchen' ? true : ((restaurant.settings?.deliveryEnabled ?? false) && planFeatures.delivery === true),
      deliveryCharge: restaurant.settings?.deliveryCharge ?? 0,
      minOrderValue: restaurant.settings?.minOrderValue ?? 0,
      gstRatePercent: restaurant.settings?.gstRatePercent ?? null,
      // Preset charges that apply by themselves ("Packaging 10%" on takeaway). The
      // kiosk adds them to the total it quotes (kioskTotals.js) — the server adds
      // the same ones to a kiosk order (utils/presetCharges.js). Manual-only and
      // disabled presets are not the customer's business.
      autoCharges: (restaurant.settings?.charges || [])
        .filter((c) => c && c.enabled !== false && c.autoApplyTo && c.autoApplyTo !== 'none')
        .map((c) => ({ name: c.name, type: c.type, value: c.value, autoApplyTo: c.autoApplyTo, ...(c.type === 'slab' ? { slabs: c.slabs || [] } : {}) })),
      takeawayEnabled: restaurant.settings?.takeawayEnabled ?? false,
      segment: restaurant.segment ?? null,
      rush,
      queueInfo: queueInfo ?? undefined,
      paymentConfig,
      // Only sent when upsell is on for the customer app — the PWA treats a missing
      // `upsell` as "show no suggestions" (cart pairings, checkout, size nudge).
      upsell: upsellOn(restaurant, 'pwa') ? {
        aggressiveness: restaurant.settings?.upsell?.aggressiveness ?? 'moderate',
        maxSuggestionsPerOrder: restaurant.settings?.upsell?.maxSuggestionsPerOrder ?? 2,
        enabled: restaurant.settings?.upsell?.enabled ?? false,
      } : undefined,
      customerAnnouncement: (restaurant.settings?.customerAnnouncement || '').trim() || undefined,
      repeatCustomer: planFeatures.repeatCustomer === true,
      settings: {
        zonePricing: restaurant.settings?.zonePricing ?? undefined,
        pwaCustomerCapture: restaurant.settings?.pwaCustomerCapture ?? 'optional',
        // The owner's own category order, so the customer app can show the menu
        // in the sequence they arranged in the dashboard instead of a built-in
        // guess. Absent or empty means "no preference" — the app falls back.
        categoryOrder: restaurant.settings?.categoryOrder ?? [],
        selfOrderPaymentMode: restaurant.settings?.selfOrderQr?.paymentMode ?? 'counter',
        selfOrderExperience: restaurant.settings?.selfOrderQr?.experience ?? 'standard',
        compactMenuRows: restaurant.flags?.compactMenuRows === true,
        categoryJumpBar: restaurant.flags?.categoryJumpBar === true,
        // Present (even empty) only with flags.categoryIcons on — its presence is
        // what switches the app to the new full-name icon row.
        categoryIcons: restaurant.flags?.categoryIcons === true
          ? toCategoryIconMap(restaurant.settings?.categoryIcons)
          : undefined,
        pwaOrderConfirm: restaurant.flags?.pwaOrderConfirm === true,
        pwaGeofence: restaurant.flags?.pwaGeofence === true,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** Public (no auth): Web App Manifest for a restaurant so "Add to Home Screen" uses restaurant name/slug. */
export async function getRestaurantManifest(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('name slug').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const name = (restaurant.slug || restaurant.name || 'Restaurant').trim() || 'Restaurant';
    const shortName = name.slice(0, 12);
    const manifest = {
      name,
      short_name: shortName,
      description: 'Scan to order at your table',
      start_url: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#ea580c',
      orientation: 'portrait',
      icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    };
    res.set('Content-Type', 'application/manifest+json');
    res.json(manifest);
  } catch (err) {
    next(err);
  }
}

const CUSTOM_MOOD_MAX_LEN = 150;

function isSameCalendarDay(date, timezone = 'Asia/Kolkata') {
  const d = new Date(date);
  const now = new Date();
  const dayStr = (dt) => dt.toLocaleDateString('en-CA', { timeZone: timezone });
  return dayStr(d) === dayStr(now);
}

export async function getMoodSuggestions(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const customMood = (req.body?.customMood || '').trim().slice(0, CUSTOM_MOOD_MAX_LEN);
    const moodRaw = (req.body?.mood || '').trim().toLowerCase().replace(/\s+/g, '_');
    const useCustomMood = customMood.length > 0;
    const mood = useCustomMood ? null : moodRaw;

    if (!useCustomMood && (!mood || !PRD_MOODS.includes(mood))) {
      return res.status(400).json({
        error: 'mood or customMood required; mood must be one of: ' + PRD_MOODS.join(', '),
      });
    }

    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended plan.tier moodPresets settings.timezone segment')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'mood')) {
      return res.status(403).json({ error: 'Mood suggestions are available on Growth plan and above' });
    }

    const now = Date.now();
    const tz = restaurant.settings?.timezone || 'Asia/Kolkata';

    if (!useCustomMood && restaurant.moodPresets?.generatedAt) {
      if (isSameCalendarDay(restaurant.moodPresets.generatedAt, tz)) {
        const preset = restaurant.moodPresets.presets?.[mood];
        if (Array.isArray(preset) && preset.length > 0) {
          return res.json({ suggestions: preset });
        }
      }
    }

    const customMoodNormalized = useCustomMood
      ? customMood.toLowerCase().trim().replace(/\s+/g, ' ').slice(0, CUSTOM_MOOD_MAX_LEN)
      : '';
    const key = `${restaurantId}:${useCustomMood ? `custom:${customMoodNormalized}` : mood}`;
    const cached = await getAICache('mood:' + key);
    if (cached && cached.expires > now) {
      return res.json({ suggestions: cached.suggestions, fromCache: true });
    }

    const moodKey = `${restaurantId}:${req.ip}`;
    let timestamps = moodRateLimit.get(moodKey) || [];
    timestamps = timestamps.filter((t) => t > now - MOOD_RATE_LIMIT_WINDOW_MS);
    if (timestamps.length >= MOOD_RATE_LIMIT_MAX) {
      return res.status(429).json({ error: 'Too many requests' });
    }
    timestamps.push(now);
    moodRateLimit.set(moodKey, timestamps);

    const items = await MenuItem.find({ restaurantId, isAvailable: true })
      .select('_id name description price priceVariants category imageUrl')
      .sort({ category: 1, sortOrder: 1 })
      .lean();
    if (items.length === 0) {
      return res.json({ suggestions: [] });
    }

    const moodLabel = useCustomMood ? customMood : (MOOD_LABELS[mood] || mood.replace(/_/g, ' '));
    const moodKeyOrText = useCustomMood ? customMood : mood;
    const moodTtlSeconds = useCustomMood ? AI_MOOD_CUSTOM_CACHE_TTL_SECONDS : AI_MOOD_CACHE_TTL_SECONDS;
    const moodTtlMs = moodTtlSeconds * 1000;
    const dietaryPreference = (req.body?.dietaryPreference || '').trim().toLowerCase();
    const dietForHeuristic = ['veg', 'jain', 'vegan'].includes(dietaryPreference) ? dietaryPreference : '';

    const planTier = (restaurant.plan?.tier || 'growth').toLowerCase();
    const brainBudget = await checkAndIncrementBrainBudget(restaurantId, planTier);
    if (brainBudget.allowed) {
      const brainData = await brain.mood({
        restaurant_id: restaurantId,
        mood_key_or_text: moodKeyOrText,
        dietary: dietForHeuristic ? [dietaryPreference] : [],
        customer_phone_hash: req.body?.customerPhoneHash || undefined,
      });
      if (brainData?.suggestions?.length > 0) {
        const suggestions = brainData.suggestions.map((s) => ({
          menuItemId: s.menuItemId,
          name: s.name,
          price: s.price,
          imageUrl: s.imageUrl,
          reason: s.reason,
        }));
        if (!useCustomMood && suggestions.length > 0) {
          await Restaurant.updateOne(
            { _id: restaurantId },
            {
              $set: {
                'moodPresets.generatedAt': new Date(),
                [`moodPresets.presets.${mood}`]: suggestions,
              },
            }
          );
        }
        await setAICache('mood:' + key, { suggestions, expires: now + moodTtlMs }, moodTtlSeconds);
        return res.json({ suggestions });
      }
    }

    const budget = await checkAndIncrementBudget(restaurantId, restaurant.plan?.tier || 'growth');
    if (!budget.allowed) {
      const fallback = await heuristicMoodSuggestions(restaurantId, dietForHeuristic);
      await setAICache('mood:' + key, { suggestions: fallback, expires: now + moodTtlMs }, moodTtlSeconds);
      return res.json({ suggestions: fallback });
    }
    const suggestions = await generateSuggestionsForMood(restaurantId, moodLabel, restaurant.plan?.tier || 'growth', restaurant.segment);

    if (!useCustomMood && suggestions.length > 0) {
      const generatedAt = new Date();
      await Restaurant.updateOne(
        { _id: restaurantId },
        {
          $set: {
            'moodPresets.generatedAt': generatedAt,
            [`moodPresets.presets.${mood}`]: suggestions,
          },
        }
      );
    }

    await setAICache('mood:' + key, { suggestions, expires: now + moodTtlMs }, moodTtlSeconds);
    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
}

const menuChatRateLimit = new Map();
const MENU_CHAT_RATE_WINDOW_MS = 60 * 1000;
const MENU_CHAT_RATE_MAX = Math.max(10, parseInt(process.env.RATE_LIMIT_MENU_CHAT_MAX, 10) || 40);

const AI_CHAT_CACHE_TTL_SECONDS = Number(process.env.AI_CHAT_CACHE_TTL_SECONDS) || 14400;
const AI_CHAT_FALLBACK_CACHE_TTL_SECONDS = Number(process.env.AI_CHAT_FALLBACK_CACHE_TTL_SECONDS) || 600;

export async function menuChat(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const message = (req.body?.message || '').trim().slice(0, 500);
    const moodContext = (req.body?.moodContext || '').trim().slice(0, 200);
    const cartItemNames = req.body?.cartItemNames || req.body?.cartItemIds;
    const cartNames = Array.isArray(cartItemNames)
      ? cartItemNames.map((n) => (typeof n === 'string' ? n : String(n)).trim()).filter(Boolean)
      : [];
    const cartCategories = Array.isArray(req.body?.cartCategories)
      ? req.body.cartCategories.map((c) => (typeof c === 'string' ? c : String(c)).trim()).filter(Boolean)
      : [];
    if (!message) {
      return res.status(400).json({ error: 'message required' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended settings.upsell plan.tier segment')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const now = Date.now();
    const rateLimitKey = `menuChat:${restaurantId}:${req.ip}`;
    let timestamps = menuChatRateLimit.get(rateLimitKey) || [];
    timestamps = timestamps.filter((t) => t > now - MENU_CHAT_RATE_WINDOW_MS);
    if (timestamps.length >= MENU_CHAT_RATE_MAX) {
      return res.status(429).json({ error: 'Too many requests' });
    }

    timestamps.push(now);
    menuChatRateLimit.set(rateLimitKey, timestamps);

    const items = await MenuItem.find({ restaurantId, isAvailable: true })
      .select('_id name description category ingredients allergens tasteProfile spiceLevel isVeg isJain isVegan avgRating reviewCount price isTodaysSpecial')
      .sort({ category: 1, sortOrder: 1 })
      .lean();
    if (items.length === 0) {
      return res.json({ reply: 'This menu has no items right now.', suggestedItemIds: [] });
    }

    const normalizedMessage = message.toLowerCase().trim().replace(/\s+/g, ' ').slice(0, 500);
    const menuHash = getMenuHash(items);
    const cartKey = [...cartNames].sort().join(',');
    const cartCategoryKey = [...cartCategories].sort().join(',');
    const dietaryPreference = (req.body?.dietaryPreference || '').trim().toLowerCase();
    const validDiet = ['veg', 'non_veg', 'jain', 'vegan'].includes(dietaryPreference) ? dietaryPreference : '';
    const cacheKey = [restaurantId, menuHash, normalizedMessage, cartKey, cartCategoryKey, validDiet, moodContext].join('|');
    const cached = await getAICache('chat:' + cacheKey);
    if (cached && !cached.fromFallback && (cached.expiresAt == null || cached.expiresAt > now)) {
      return res.json({
        reply: cached.reply,
        suggestedItemIds: cached.suggestedItemIds || [],
        intent: cached.intent,
        fromCache: true,
      });
    }

    const filteredItems = filterMenuForAI(items, message, validDiet, cartCategories);
    const menuSummary = buildMenuPromptLines(filteredItems);

    let cartContext = '';
    if (cartNames.length > 0) {
      cartContext = ` The customer currently has in cart: ${cartNames.join(', ')}.`;
      if (cartCategories.length > 0) {
        cartContext += ` These items are in categories: ${[...new Set(cartCategories)].join(', ')}. Do NOT suggest dishes from these same categories again—suggest complementary items only (e.g. beverages or sides with mains, mains after starters, desserts or drinks after they have ordered).`;
      } else {
        cartContext += ` When relevant, suggest complementary drinks, sides, or desserts.`;
      }
    }
    let moodContextLine = '';
    if (moodContext.length > 0) {
      moodContextLine = ` The customer previously said their mood is: ${moodContext}. You can suggest alternatives or other dishes that fit this mood.`;
    }
    let dietaryLine = '';
    if (validDiet === 'veg') {
      dietaryLine = " The customer prefers VEGETARIAN options only. Suggest only dishes with veg=true. Do not suggest any non-vegetarian dishes.";
    } else if (validDiet === 'non_veg') {
      dietaryLine = " The customer is open to non-vegetarian options. You may suggest both veg and non-veg dishes.";
    } else if (validDiet === 'jain') {
      dietaryLine = " The customer prefers JAIN options (no onion, no garlic, no root vegetables; vegetarian). Suggest only dishes that are jain=true, or clearly vegetarian without onion/garlic. Do not suggest non-veg or dishes with onion/garlic.";
    } else if (validDiet === 'vegan') {
      dietaryLine = " The customer prefers VEGAN options (no dairy, no eggs, no honey; plant-based only). Suggest only dishes that are vegan=true, or clearly free of dairy and eggs. Do not suggest non-veg or vegetarian dishes that contain dairy or eggs.";
    }
    let upsellLine = '';
    const priorityIds = restaurant.settings?.upsell?.priorityItemIds;
    if (Array.isArray(priorityIds) && priorityIds.length > 0) {
      const validUpsellIds = priorityIds
        .map((id) => (id && id.toString && id.toString()) || String(id))
        .filter((id) => filteredItems.some((i) => i._id.toString() === id));
      if (validUpsellIds.length > 0) {
        upsellLine = ` When relevant, prefer suggesting these menu item IDs (restaurant's featured upsell items): ${validUpsellIds.join(', ')}.`;
      }
    }

    // Try brain first (Growth+ preferred; brain has own API key)
    const brainBudget = await checkAndIncrementBrainBudget(restaurantId, restaurant.plan?.tier || 'growth', 'brain');
    if (brainBudget.allowed) {
      const brainPayload = {
        restaurant_id: restaurantId,
        message,
        cart: cartNames.map((n) => ({ name: n })),
        dietary: validDiet ? [validDiet] : [],
        mood: moodContext || undefined,
        cartItemNames: cartNames,
        cartCategories,
        dietaryPreference: validDiet,
        moodContext,
      };
      const brainResult = await brain.chatSync(brainPayload);
      if (brainResult && typeof brainResult.reply === 'string' && brainResult.reply.length > 0) {
        const reply = brainResult.reply;
        const suggestedItemIds = Array.isArray(brainResult.suggestedItemIds) ? brainResult.suggestedItemIds : [];
        const intent = brainResult.intent || undefined;
        await setAICache(
          'chat:' + cacheKey,
          {
            reply,
            suggestedItemIds,
            intent,
            fromFallback: false,
            expiresAt: now + AI_CHAT_CACHE_TTL_SECONDS * 1000,
          },
          AI_CHAT_CACHE_TTL_SECONDS
        );
        return res.json({ reply, suggestedItemIds, intent, fromCache: false });
      }
    }

    const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
    if (!apiKey) {
      const fallback = await intelligentChatFallback({
        restaurantId,
        message,
        items,
        dietaryPref: validDiet,
        cartNames,
        cartCategories,
        moodContext,
        restaurant,
      });
      await setAICache(
        'chat:' + cacheKey,
        {
          reply: fallback.reply,
          suggestedItemIds: fallback.suggestedItemIds || [],
          intent: fallback.intent,
          fromFallback: true,
          expiresAt: now + AI_CHAT_FALLBACK_CACHE_TTL_SECONDS * 1000,
        },
        AI_CHAT_FALLBACK_CACHE_TTL_SECONDS
      );
      return res.json({
        reply: fallback.reply,
        suggestedItemIds: fallback.suggestedItemIds || [],
        intent: fallback.intent,
        fromCache: false,
      });
    }
    const budget = await checkAndIncrementBudget(restaurantId, restaurant.plan?.tier || 'growth');
    if (!budget.allowed) {
      const fallback = await intelligentChatFallback({
        restaurantId,
        message,
        items,
        dietaryPref: validDiet,
        cartNames,
        cartCategories,
        moodContext,
        restaurant,
      });
      await setAICache(
        'chat:' + cacheKey,
        {
          reply: fallback.reply,
          suggestedItemIds: fallback.suggestedItemIds || [],
          intent: fallback.intent,
          fromFallback: true,
          expiresAt: now + AI_CHAT_FALLBACK_CACHE_TTL_SECONDS * 1000,
        },
        AI_CHAT_FALLBACK_CACHE_TTL_SECONDS
      );
      return res.json({
        reply: fallback.reply,
        suggestedItemIds: fallback.suggestedItemIds || [],
        intent: fallback.intent,
        fromCache: false,
      });
    }

    let reply;
    let suggestedItemIds = [];
    let intent;
    const placeOrderInstruction = ` If the customer wants to place their order (e.g. "place order", "order the food", "we're ready to order", "please place the order", "send the order"), reply in a friendly way confirming you will place it, and at the end of your reply add exactly one line: INTENT: place_order. Do NOT add INTENT for "bill please" or "check please" (that is a separate bill request). If the customer is only asking for recommendations or adding items, do not include INTENT: place_order.`;
    const languageRule = `CRITICAL: Reply in the EXACT same language and style as the customer's message. If they write in English only, reply in English only. If they write in Hindi (Devanagari), reply in Hindi. If they write in Hinglish (mix of Hindi + English), reply in Hinglish. If they write in Marathi, Tamil, Telugu, Kannada, or any other Indian language, reply in that language. Never switch to a different language than the one the customer used.`;
    const segmentPrompt = getSegmentPrompt(restaurant.segment, restaurant.name);
    const segmentPrefix = segmentPrompt.systemPrefix ? segmentPrompt.systemPrefix + ' ' : '';
    const systemPrompt = `${segmentPrefix}You are a helpful assistant for the restaurant "${restaurant.name}". You can ONLY suggest dishes from the menu below. Be brief and friendly. ${languageRule} Do not suggest dishes the customer has already added (same name or same category as in their cart). Suggest complementary items: e.g. beverages or sides with mains, mains after starters, desserts or drinks after they have ordered.${dietaryLine} If the customer asks for recommendations, suggest 1-3 dishes and at the end of your reply include a line: SUGGESTED_IDS: id1,id2,id3 (the exact _id values from the menu, comma-separated). If you cannot suggest specific dishes, omit SUGGESTED_IDS. Use the menu's ingredients, allergens, and tasteProfile to answer questions accurately.${placeOrderInstruction}${cartContext}${moodContextLine}${upsellLine}

Menu format: id|name|category|diet(V=veg,N=non-veg,J=jain,Vn=vegan)|spice|description
${menuSummary}`;

    try {
      const chatMessage = await client.messages.create({
        max_tokens: 512,
        model: AI_MODELS.fast,
        system: systemPrompt,
        messages: [{ role: 'user', content: message }],
      });
      const text = chatMessage.content?.[0]?.type === 'text' ? chatMessage.content[0].text : '';
      reply = text.trim();
      const idsMatch = reply.match(/SUGGESTED_IDS:\s*([^\n]+)/);
      if (idsMatch) {
        const idsStr = idsMatch[1].trim();
        reply = reply.replace(/\n?SUGGESTED_IDS:[^\n]+/, '').trim();
        const validIds = new Set(filteredItems.map((i) => i._id.toString()));
        idsStr.split(',').forEach((id) => {
          const cleaned = id.trim();
          if (validIds.has(cleaned)) suggestedItemIds.push(cleaned);
        });
      }
      const placeOrderMatch = reply.match(/\n?INTENT:\s*place_order\s*$/im);
      if (placeOrderMatch) {
        reply = reply.replace(/\n?INTENT:\s*place_order\s*$/im, '').trim();
        intent = 'place_order';
      }
    } catch (aiErr) {
      console.warn('[menuChat] Claude API error, using fallback:', aiErr.message);
      const fallback = await intelligentChatFallback({
        restaurantId,
        message,
        items,
        dietaryPref: validDiet,
        cartNames,
        cartCategories,
        moodContext,
        restaurant,
      });
      await setAICache(
        'chat:' + cacheKey,
        {
          reply: fallback.reply,
          suggestedItemIds: fallback.suggestedItemIds || [],
          intent: fallback.intent,
          fromFallback: true,
          expiresAt: now + AI_CHAT_FALLBACK_CACHE_TTL_SECONDS * 1000,
        },
        AI_CHAT_FALLBACK_CACHE_TTL_SECONDS
      );
      return res.json({
        reply: fallback.reply,
        suggestedItemIds: fallback.suggestedItemIds || [],
        intent: fallback.intent,
        fromCache: false,
      });
    }

    await setAICache(
      'chat:' + cacheKey,
      {
        reply,
        suggestedItemIds,
        intent,
        fromFallback: false,
        expiresAt: now + AI_CHAT_CACHE_TTL_SECONDS * 1000,
      },
      AI_CHAT_CACHE_TTL_SECONDS
    );

    res.json({ reply, suggestedItemIds, intent });
  } catch (err) {
    next(err);
  }
}

export async function startGroup(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const { tableId, sessionId, tableToken } = req.body || {};
    if (!restaurantId) {
      return res.status(400).json({ error: 'restaurantId required' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended plan')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'groupOrder')) {
      return res.status(403).json({ error: 'Group ordering is available on Growth plan and above' });
    }

    let table = null;
    if (tableId) {
      table = await Table.findOne({ _id: tableId, restaurantId, isActive: true }).lean();
    } else if (tableToken) {
      table = await Table.findOne({ qrToken: tableToken, restaurantId, isActive: true }).lean();
    }
    if (!table) {
      return res.status(400).json({ error: 'Valid tableId or tableToken required' });
    }

    const groupId = await createGroup(restaurantId);
    const baseUrl = process.env.PWA_URL || process.env.CLIENT_URL || '';
    const joinLink = baseUrl ? `${baseUrl.replace(/\/$/, '')}/menu?group=${groupId}` : null;
    return res.status(201).json({
      groupId,
      joinCode: groupId,
      joinLink,
    });
  } catch (err) {
    next(err);
  }
}

export async function getGroupCart(req, res, next) {
  try {
    const { restaurantId, groupId } = req.params;
    if (!restaurantId || !groupId) {
      return res.status(400).json({ error: 'restaurantId and groupId required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('isSuspended plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'groupOrder')) {
      return res.status(403).json({ error: 'Group ordering is available on Growth plan and above' });
    }
    const groupRestaurantId = await getGroupRestaurantId(groupId);
    if (groupRestaurantId !== restaurantId) {
      return res.status(404).json({ error: 'Group not found' });
    }
    const meta = await getCartWithMeta(groupId);
    if (meta === null) return res.status(404).json({ error: 'Group not found or expired' });
    return res.json({ items: meta.items, memberCount: meta.memberCount });
  } catch (err) {
    next(err);
  }
}

export async function joinGroup(req, res, next) {
  try {
    const { restaurantId, groupId } = req.params;
    if (!restaurantId || !groupId) {
      return res.status(400).json({ error: 'restaurantId and groupId required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('isSuspended plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'groupOrder')) {
      return res.status(403).json({ error: 'Group ordering is available on Growth plan and above' });
    }
    const groupRestaurantId = await getGroupRestaurantId(groupId);
    if (groupRestaurantId !== restaurantId) {
      return res.status(404).json({ error: 'Group not found' });
    }
    const meta = await joinGroupService(groupId);
    if (meta === null) return res.status(404).json({ error: 'Group not found or expired' });
    const io = req.app.get('io');
    if (io) {
      const customerNs = io.of('/customer');
      customerNs.to(`group:${groupId}`).emit('group:cart_updated', { items: meta.items, memberCount: meta.memberCount });
    }
    return res.json({ items: meta.items, memberCount: meta.memberCount });
  } catch (err) {
    next(err);
  }
}

export async function leaveGroup(req, res, next) {
  try {
    const { restaurantId, groupId } = req.params;
    if (!restaurantId || !groupId) {
      return res.status(400).json({ error: 'restaurantId and groupId required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('isSuspended plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'groupOrder')) {
      return res.status(403).json({ error: 'Group ordering is available on Growth plan and above' });
    }
    const groupRestaurantId = await getGroupRestaurantId(groupId);
    if (groupRestaurantId !== restaurantId) {
      return res.status(404).json({ error: 'Group not found' });
    }
    const meta = await leaveGroupService(groupId);
    if (meta === null) return res.status(404).json({ error: 'Group not found or expired' });
    const io = req.app.get('io');
    if (io) {
      const customerNs = io.of('/customer');
      customerNs.to(`group:${groupId}`).emit('group:cart_updated', { items: meta.items, memberCount: meta.memberCount });
    }
    return res.status(200).json({ items: meta.items, memberCount: meta.memberCount });
  } catch (err) {
    next(err);
  }
}

export async function updateGroupCart(req, res, next) {
  try {
    const { restaurantId, groupId } = req.params;
    const bodyItems = req.body?.items;
    if (!restaurantId || !groupId) {
      return res.status(400).json({ error: 'restaurantId and groupId required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('isSuspended plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'groupOrder')) {
      return res.status(403).json({ error: 'Group ordering is available on Growth plan and above' });
    }
    if (!(await groupExists(groupId))) {
      return res.status(404).json({ error: 'Group not found or expired' });
    }
    const groupRestaurantId = await getGroupRestaurantId(groupId);
    if (groupRestaurantId !== restaurantId) {
      return res.status(404).json({ error: 'Group not found' });
    }
    await setCart(groupId, Array.isArray(bodyItems) ? bodyItems : []);
    const meta = await getCartWithMeta(groupId);
    const io = req.app.get('io');
    if (io && meta) {
      const customerNs = io.of('/customer');
      customerNs.to(`group:${groupId}`).emit('group:cart_updated', { items: meta.items, memberCount: meta.memberCount });
    }
    return res.json(meta ? { items: meta.items, memberCount: meta.memberCount } : { items: [], memberCount: 0 });
  } catch (err) {
    next(err);
  }
}

export async function requestBill(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const tableToken = (req.body?.tableToken ?? req.query?.tableToken ?? '').trim();
    if (!restaurantId || !tableToken) {
      return res.status(400).json({ error: 'restaurantId and tableToken required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name isSuspended').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const table = await Table.findOne({ qrToken: tableToken, restaurantId, isActive: true }).lean();
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    });
    if (!session) {
      return res.status(400).json({ error: 'No active session for this table' });
    }

    session.billRequestedAt = session.billRequestedAt || new Date();
    await session.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('bill:requested', {
        tableId: table._id,
        tableNumber: table.tableNumber,
        tableLabel: table.label,
        sessionId: session._id,
        requestedAt: session.billRequestedAt,
      });
    }
    try {
      await createNotification(io, {
        restaurantId, type: 'bill_asked',
        title: `Bill requested — ${table.label || 'Table ' + table.tableNumber}`,
        severity: 'high',
        refType: 'session', refId: session._id,
        deepLink: `/qsr-pos?highlight=${table.tableNumber}`,
        meta: { tableNumber: table.tableNumber },
      });
    } catch (e) { console.error('[notif] bill:requested', e); }
    return res.json({ ok: true, requestedAt: session.billRequestedAt });
  } catch (err) {
    next(err);
  }
}

/** Public (no auth): session status for current table (e.g. bill requested). For PWA to show "Waiting for bill" on load/refresh. */
export async function getSessionStatus(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const tableToken = (req.query?.tableToken ?? '').trim();
    if (!restaurantId || !tableToken) {
      return res.json({});
    }
    const table = await Table.findOne({ qrToken: tableToken, restaurantId, isActive: true }).lean();
    if (!table) return res.json({});
    const includeBill =
      req.query?.includeCustomerBill === '1' ||
      req.query?.includeCustomerBill === 'true';

    const session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    })
      .select(includeBill ? 'billRequestedAt payment.status manualDiscount' : 'billRequestedAt payment.status')
      .lean();
    if (!session) return res.json({});
    const sessionPaymentStatus = session.payment?.status === 'paid' ? 'paid' : 'unpaid';
    const base = {
      billRequestedAt: session.billRequestedAt ?? null,
      sessionPaymentStatus,
    };

    if (includeBill) {
      const orders = await Order.find({
        restaurantId,
        tableId: table._id,
        sessionId: session._id,
        orderType: { $in: ['dine_in', 'counter'] },
        status: { $ne: 'cancelled' },
      })
        .sort({ createdAt: 1 })
        .select('orderNumber items subtotal total createdAt appliedOffer _id')
        .lean();
      const restaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
      const billBreakdown = computeSessionBill(session, orders, restaurant?.settings?.gstRatePercent);
      base.customerBill = {
        orders: sanitizeOrdersForCustomer(orders),
        managerDiscountAmount: billBreakdown.manualDiscountAmount,
        rawSubtotal: billBreakdown.rawSubtotal,
        offerDiscountTotal: billBreakdown.offerDiscountTotal,
        subtotalAfterOffers: billBreakdown.subtotalAfterOffers,
        gstBreakdown: {
          taxableValue: billBreakdown.taxableValue,
          cgstPercent: billBreakdown.cgstPercent,
          sgstPercent: billBreakdown.sgstPercent,
          cgstAmount: billBreakdown.cgstAmount,
          sgstAmount: billBreakdown.sgstAmount,
          totalTax: billBreakdown.totalTax,
          grandTotal: billBreakdown.grandTotal,
        },
        grandTotal: billBreakdown.grandTotal,
      };
    }

    return res.json(base);
  } catch (err) {
    next(err);
  }
}

const DEFAULT_AVG_DINING_MINUTES = 45;
const DEFAULT_TURNOVER_BUFFER_MINUTES = 5;
const BILL_TO_FREE_MINUTES = 10;

/** Public (no auth): waitlist view for a restaurant. Requires waitlist feature and restaurant not suspended. */
export async function getWaitlistView(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended plan settings.avgDiningDurationMinutes settings.turnoverBufferMinutes')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    if (!hasPlanFeature(restaurant, 'waitlist')) {
      return res.status(404).json({ error: 'Waitlist not available' });
    }

    const [waitlistEntries, openSessions, tables, learnedAvgDining, smartAvgDining] = await Promise.all([
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
      Table.find({ restaurantId, isActive: true }).select('_id tableNumber label capacity tableType floorOrWing').lean(),
      getLearnedAvgDiningMinutes(restaurantId),
      getSmartAvgDining(restaurantId),
    ]);

    const settings = restaurant?.settings || {};
    const avgDiningMin =
      learnedAvgDining != null
        ? learnedAvgDining
        : Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES;
    const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;

    const withEstimates = computeWaitEstimatesSmart(
      openSessions,
      waitlistEntries,
      tables || [],
      avgDiningMin,
      turnoverBufferMin,
      smartAvgDining
    );

    const entries = withEstimates.map((e) => ({
      position: e.position,
      guestName: e.guestName || '',
      partySize: e.partySize ?? 1,
      estimatedWaitMinutes: e.estimatedWaitMinutes ?? 0,
      // Guest-facing band. Staff read the exact figure on the dashboard instead.
      waitRange: waitRange(e.estimatedWaitMinutes ?? 0),
    }));

    res.json({
      restaurantName: restaurant.name || '',
      entries,
    });
  } catch (err) {
    next(err);
  }
}

/** Public: self-service waitlist join. Returns entryId, viewToken, position, estimatedWaitMinutes. */
export async function joinWaitlist(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended plan settings.avgDiningDurationMinutes settings.turnoverBufferMinutes')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (restaurant.isSuspended) {
      return res.status(403).json({ error: 'Restaurant unavailable' });
    }
    if (!hasPlanFeature(restaurant, 'waitlist')) {
      return res.status(404).json({ error: 'Waitlist not available' });
    }

    const { guestName, partySize, phone } = req.body || {};
    // #322 Bug 6: same guard as the staff-side create. A guest who mistypes their
    // own number never gets the "your table is ready" message.
    if (phone != null && String(phone).trim() && !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    }
    const viewToken = crypto.randomBytes(16).toString('hex');
    const entry = await WaitlistEntry.create({
      restaurantId,
      guestName: guestName ? String(guestName).trim().slice(0, 200) : undefined,
      partySize: partySize != null ? Math.max(1, Math.min(99, Number(partySize) || 1)) : undefined,
      phone: phone ? String(phone).trim().slice(0, 30) : undefined,
      status: 'waiting',
      viewToken,
    });

    const [waitlistEntries, openSessions, tables, learnedAvgDining, smartAvgDining] = await Promise.all([
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
      Table.find({ restaurantId, isActive: true }).select('_id tableNumber label capacity tableType floorOrWing').lean(),
      getLearnedAvgDiningMinutes(restaurantId),
      getSmartAvgDining(restaurantId),
    ]);
    const settings = restaurant?.settings || {};
    const avgDiningMin =
      learnedAvgDining != null
        ? learnedAvgDining
        : Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES;
    const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;

    const withEstimates = computeWaitEstimatesSmart(
      openSessions,
      waitlistEntries,
      tables || [],
      avgDiningMin,
      turnoverBufferMin,
      smartAvgDining
    );
    const myEstimate = withEstimates.find((e) => e._id.toString() === entry._id.toString());
    const quotedWaitMinutes = myEstimate ? myEstimate.estimatedWaitMinutes ?? 0 : 0;
    if (quotedWaitMinutes > 0) {
      await WaitlistEntry.updateOne({ _id: entry._id }, { $set: { quotedWaitMinutes } });
    }

    res.status(201).json({
      entryId: entry._id,
      viewToken: entry.viewToken,
      position: myEstimate ? myEstimate.position : withEstimates.length,
      estimatedWaitMinutes: quotedWaitMinutes,
      waitRange: waitRange(quotedWaitMinutes),
    });
  } catch (err) {
    next(err);
  }
}

/** Public: get "my" waitlist entry by entryId + viewToken. Returns status, position/estimatedWaitMinutes when waiting, tableNumber+tableToken when seated. */
export async function getMyWaitlistEntry(req, res, next) {
  try {
    const { restaurantId, entryId } = req.params;
    const viewToken = (req.query.viewToken || '').trim();
    if (!viewToken) {
      return res.status(404).json({ error: 'Not found' });
    }

    const entry = await WaitlistEntry.findOne({ _id: entryId, restaurantId }).lean();
    if (!entry || entry.viewToken !== viewToken) {
      return res.status(404).json({ error: 'Not found' });
    }

    if (entry.status === 'cancelled') {
      return res.json({ status: 'cancelled' });
    }

    if (entry.status === 'seated' && entry.tableId) {
      const table = await Table.findById(entry.tableId).select('tableNumber qrToken').lean();
      if (!table) {
        return res.json({ status: 'seated', tableNumber: null });
      }
      return res.json({
        status: 'seated',
        tableNumber: table.tableNumber,
        tableToken: table.qrToken,
      });
    }

    if (entry.status === 'waiting') {
      const [waitlistEntries, openSessions, tables, learnedAvgDining, smartAvgDining] = await Promise.all([
        WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
        TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
        Table.find({ restaurantId, isActive: true }).select('_id tableNumber label capacity tableType floorOrWing').lean(),
        getLearnedAvgDiningMinutes(restaurantId),
        getSmartAvgDining(restaurantId),
      ]);
      const restaurantDoc = await Restaurant.findById(restaurantId)
        .select('settings.avgDiningDurationMinutes settings.turnoverBufferMinutes')
        .lean();
      const settings = restaurantDoc?.settings || {};
      const avgDiningMin =
        learnedAvgDining != null
          ? learnedAvgDining
          : Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES;
      const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;

      const withEstimates = computeWaitEstimatesSmart(
        openSessions,
        waitlistEntries,
        tables || [],
        avgDiningMin,
        turnoverBufferMin,
        smartAvgDining
      );
      const myEstimate = withEstimates.find((e) => e._id.toString() === entryId);
      return res.json({
        status: 'waiting',
        position: myEstimate ? myEstimate.position : 0,
        estimatedWaitMinutes: myEstimate ? myEstimate.estimatedWaitMinutes ?? 0 : 0,
        waitRange: waitRange(myEstimate ? myEstimate.estimatedWaitMinutes ?? 0 : 0),
        totalWaitingCount: waitlistEntries.length,
      });
    }

    return res.json({ status: entry.status });
  } catch (err) {
    next(err);
  }
}

/** Public: customer self-cancel waitlist entry. Requires viewToken in query. */
export async function cancelWaitlistEntry(req, res, next) {
  try {
    const { restaurantId, entryId } = req.params;
    const viewToken = (req.query.viewToken || '').trim();
    if (!viewToken) {
      return res.status(404).json({ error: 'Not found' });
    }
    const entry = await WaitlistEntry.findOne({ _id: entryId, restaurantId }).lean();
    if (!entry || entry.viewToken !== viewToken) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (entry.status !== 'waiting') {
      return res.status(400).json({ error: 'Entry is not waiting' });
    }
    await WaitlistEntry.updateOne(
      { _id: entryId, restaurantId },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: 'customer_request',
        },
      }
    );
    const io = req.app.get('io');
    if (io) {
      emitWaitlistUpdate(io, restaurantId, { entryId, status: 'cancelled' });
      emitWaitlistEntryStatus(io, entryId, { status: 'cancelled' });
    }
    return res.status(204).send();
  } catch (err) {
    next(err);
  }
}

export async function getOrderStatus(req, res, next) {
  try {
    const { orderNumber, restaurantId } = req.query;
    if (!orderNumber || !restaurantId) {
      return res.status(400).json({ error: 'orderNumber and restaurantId required' });
    }
    const order = await Order.findOne(
      { orderNumber, restaurantId },
      'status orderNumber restaurantId orderType estimatedTime items captainNote'
    ).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const itemNames = (order.items || []).map((i) => i.name).filter(Boolean);
    res.json({
      orderNumber: order.orderNumber,
      restaurantId: order.restaurantId,
      status: order.status,
      orderType: order.orderType,
      ...(order.estimatedTime != null && { estimatedTime: order.estimatedTime }),
      ...(itemNames.length > 0 && { itemNames }),
      ...(order.captainNote != null && order.captainNote !== '' && { captainNote: order.captainNote }),
    });
  } catch (err) {
    next(err);
  }
}

export async function savePushSubscription(req, res, next) {
  try {
    const { orderId } = req.params;
    const subscription = req.body;
    if (!orderId || !subscription) {
      return res.status(400).json({ error: 'orderId and subscription required' });
    }
    const order = await Order.findById(orderId).select('_id restaurantId').lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(order.restaurantId).select('plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!hasPlanFeature(restaurant, 'push')) {
      return res.status(403).json({ error: 'Push notifications are available on Growth plan and above' });
    }
    if (!isPushConfigured()) {
      return res.status(503).json({ error: 'Push notifications not configured' });
    }
    await savePushSubscriptionToDb(orderId, subscription);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function saveMarketingPushSubscription(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const body = req.body || {};
    const { endpoint, keys, customerPhone, lastOrderedAt, orderCount, dietaryPref } = body;
    const subscription = endpoint && keys ? { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } : body;
    if (!restaurantId || !subscription?.endpoint || !subscription?.keys) {
      return res.status(400).json({ error: 'restaurantId and subscription (endpoint, keys) required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });
    if (!hasPlanFeature(restaurant, 'push')) {
      return res.status(403).json({ error: 'Push notifications are available on Growth plan and above' });
    }
    if (!isPushConfigured()) {
      return res.status(503).json({ error: 'Push notifications not configured' });
    }
    let metadata = {};
    if (customerPhone != null) metadata.customerPhone = truncate(customerPhone, MAX_LENGTHS.customerPhone);
    if (lastOrderedAt != null) metadata.lastOrderedAt = new Date(lastOrderedAt);
    if (orderCount != null) metadata.orderCount = Math.max(0, Number(orderCount));
    if (dietaryPref != null) metadata.dietaryPref = truncate(dietaryPref, 50);
    metadata.subscribedAt = new Date();
    if (metadata.customerPhone) {
      const customer = await Customer.findOne({
        restaurantId,
        phone: normalizePhoneForLookup(metadata.customerPhone),
      })
        .select('lastOrderAt orderCount')
        .lean();
      if (customer) {
        if (metadata.lastOrderedAt == null && customer.lastOrderAt) metadata.lastOrderedAt = customer.lastOrderAt;
        if (metadata.orderCount == null && customer.orderCount != null) metadata.orderCount = customer.orderCount;
      }
    }
    await saveMarketingSubscription(restaurantId, subscription, metadata);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function recordPushEvent(req, res, next) {
  try {
    const { tag, event: eventType } = req.body || {};
    if (!tag || eventType !== 'clicked') {
      return res.status(400).json({ error: 'tag and event "clicked" required' });
    }
    let restaurantId = null;
    let subscriptionType = 'order';
    if (String(tag).startsWith('marketing-')) {
      const id = String(tag).slice('marketing-'.length);
      if (mongoose.Types.ObjectId.isValid(id)) {
        restaurantId = new mongoose.Types.ObjectId(id);
        subscriptionType = 'marketing';
      }
    }
    await PushEvent.create({
      restaurantId,
      subscriptionType,
      event: 'clicked',
      notificationTag: String(tag).slice(0, 100),
    });
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getDishSummary(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('name isSuspended')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const reviews = await Review.find({ restaurantId, status: 'approved' })
      .select('dishRatings orderId ownerReply createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const byDish = {};
    let totalStars = 0;
    let totalCount = 0;

    for (const rev of reviews) {
      const orderId = rev.orderId?.toString();
      const ownerReply = rev.ownerReply;
      for (const dr of rev.dishRatings || []) {
        const id = dr.menuItemId?.toString();
        if (!id) continue;
        if (!byDish[id]) {
          byDish[id] = { sum: 0, count: 0, snippets: [] };
        }
        const n = Number(dr.stars) || 0;
        byDish[id].sum += n;
        byDish[id].count += 1;
        totalStars += n;
        totalCount += 1;
        if (byDish[id].snippets.length < 3) {
          byDish[id].snippets.push({
            stars: dr.stars,
            comment: dr.comment || undefined,
            ownerReply: ownerReply || undefined,
            verifiedOrder: true,
          });
        }
      }
    }

    const dishSummaries = Object.entries(byDish).map(([menuItemId, data]) => ({
      menuItemId,
      avgStars: data.count > 0 ? Math.round((data.sum / data.count) * 10) / 10 : 0,
      reviewCount: data.count,
      snippets: data.snippets,
    }));

    const restaurantRating = {
      avgStars: totalCount > 0 ? Math.round((totalStars / totalCount) * 10) / 10 : 0,
      reviewCount: totalCount,
    };

    res.json({ dishSummaries, restaurantRating });
  } catch (err) {
    next(err);
  }
}

export async function identifyCustomer(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { phone, name } = req.body || {};
    const rawPhone = phone != null ? String(phone).trim() : '';
    if (!rawPhone) {
      return res.status(400).json({ error: 'phone required' });
    }
    const normalized = normalizePhoneForLookup(rawPhone);
    // A half-typed number ("0", "08", "085"...) must never become a Customer: older
    // customer-app builds call identify on every keystroke.
    if (!normalized || !isValidPhone(rawPhone)) {
      return res.status(400).json({ error: 'valid phone required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name isSuspended plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    let customer = await Customer.findOne({ restaurantId, phone: normalized }).lean();
    const now = new Date();
    const nameStr = name != null ? String(name).trim().slice(0, 100) : '';

    if (customer) {
      await Customer.updateOne(
        { _id: customer._id },
        { $set: { lastSeenAt: now, ...(nameStr && { name: nameStr }) } }
      );
      customer = { ...customer, lastSeenAt: now, name: nameStr || customer.name };
      const payload = {
        customer: {
          _id: customer._id,
          name: customer.name || '',
          phone: customer.phone,
          orderCount: customer.orderCount ?? 0,
          lastOrderAt: customer.lastOrderAt,
          loyaltyPoints: customer.loyaltyPoints ?? 0,
        },
        isReturning: true,
      };
      if (hasPlanFeature(restaurant, 'repeatCustomer')) {
        const brainBudget = await checkAndIncrementBrainBudget(restaurantId, restaurant.plan?.tier || 'growth', 'brain');
        if (brainBudget.allowed) {
          const phoneHash = crypto.createHash('sha256').update(`${restaurantId}:${normalized}`).digest('hex');
          const brainResult = await brain.identify({
            restaurant_id: restaurantId,
            phone_hash: phoneHash,
            name: nameStr || undefined,
            restaurant_name: restaurant.name || undefined,
            plan_tier: restaurant.plan?.tier || 'starter',
          });
          if (brainResult) {
            payload.brain = brainResult;
          }
        }
        // Fallback for "Your usual": the Sling brain may be unavailable or hold no
        // history — derive the customer's last order straight from Mongo so the
        // reorder flow works regardless of the brain.
        if (!(payload.brain?.last_order_items?.length)) {
          const lastOrder = await Order.findOne({
            restaurantId,
            $or: [{ customerId: customer._id }, { customerPhone: normalized }],
            status: { $in: ['received', 'preparing', 'ready', 'served', 'delivered'] },
          }).sort({ createdAt: -1 }).select('items').lean();
          const lastItems = (lastOrder?.items || [])
            .filter((l) => l.menuItemId)
            .map((l) => ({ menuItemId: l.menuItemId?.toString?.() ?? l.menuItemId, name: l.name, quantity: l.quantity || 1 }));
          if (lastItems.length) {
            payload.brain = { ...(payload.brain || {}), last_order_items: lastItems };
          }
        }
      }
      return res.json(payload);
    }

    const newCustomer = await Customer.create({
      restaurantId,
      phone: normalized,
      name: nameStr,
      firstSeenAt: now,
      lastSeenAt: now,
    });
    const payload = {
      customer: {
        _id: newCustomer._id,
        name: newCustomer.name || '',
        phone: newCustomer.phone,
        orderCount: 0,
        lastOrderAt: null,
        loyaltyPoints: 0,
      },
      isReturning: false,
    };
    if (hasPlanFeature(restaurant, 'repeatCustomer')) {
      const brainBudget = await checkAndIncrementBrainBudget(restaurantId, restaurant.plan?.tier || 'growth', 'brain');
      if (brainBudget.allowed) {
        const phoneHash = crypto.createHash('sha256').update(`${restaurantId}:${normalized}`).digest('hex');
        const brainResult = await brain.identify({
          restaurant_id: restaurantId,
          phone_hash: phoneHash,
          name: nameStr || undefined,
          restaurant_name: restaurant.name || undefined,
          plan_tier: restaurant.plan?.tier || 'starter',
        });
        if (brainResult) {
          payload.brain = brainResult;
        }
      }
    }
    return res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
}

export async function getCustomerSuggestions(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const phone = req.query.phone;
    const raw = phone != null ? String(phone).trim() : '';
    const normalized = raw ? normalizePhoneForLookup(raw) : '';
    if (!normalized) {
      return res.json({ suggestions: [] });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name isSuspended').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const customer = await Customer.findOne({ restaurantId, phone: normalized })
      .select('_id')
      .lean();
    if (!customer) return res.json({ suggestions: [] });

    const orders = await Order.find({
      restaurantId,
      customerId: customer._id,
      status: { $in: ['received', 'preparing', 'ready', 'served', 'delivered'] },
    })
      .select('items')
      .lean();
    const countByItem = new Map();
    for (const o of orders) {
      for (const line of o.items || []) {
        const id = line.menuItemId?.toString?.();
        if (!id) continue;
        countByItem.set(id, (countByItem.get(id) || 0) + (line.quantity || 0));
      }
    }
    const sorted = [...countByItem.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([menuItemId]) => menuItemId);
    if (sorted.length === 0) return res.json({ suggestions: [] });

    const items = await MenuItem.find({
      _id: { $in: sorted },
      restaurantId,
      isAvailable: true,
    })
      .select('_id name price category imageUrl')
      .lean();
    const itemMap = new Map(items.map((i) => [i._id.toString(), i]));
    const suggestions = sorted
      .map((id) => itemMap.get(id))
      .filter(Boolean)
      .slice(0, 8);
    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
}

export async function submitReview(req, res, next) {
  try {
    const {
      orderId,
      sessionId,
      customerId: customerIdBody,
      customerName,
      customerPhone,
      dishRatings,
      deliveryRating,
    } = req.body;
    if (!orderId) {
      return res.status(400).json({ error: 'orderId required' });
    }
    const order = await Order.findById(orderId).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!['served', 'delivered'].includes(order.status)) {
      return res.status(400).json({ error: 'Order must be served or delivered before review' });
    }
    const existing = await Review.findOne({ orderId }).lean();
    if (existing) return res.status(409).json({ error: 'Review already submitted for this order' });

    let customerId = undefined;
    if (customerIdBody) {
      const cust = await Customer.findOne({
        _id: customerIdBody,
        restaurantId: order.restaurantId,
      }).select('_id').lean();
      if (cust) customerId = cust._id;
    }

    const payload = {
      orderId,
      restaurantId: order.restaurantId,
      sessionId: sessionId || undefined,
      customerId: customerId || undefined,
      customerName: customerName ? String(customerName).slice(0, 100) : 'Anonymous',
      customerPhone: customerPhone ? String(customerPhone).slice(0, 20) : undefined,
      status: 'pending',
    };
    if (Array.isArray(dishRatings) && dishRatings.length) {
      payload.dishRatings = dishRatings.slice(0, 50).map((r) => ({
        menuItemId: r.menuItemId,
        menuItemName: r.menuItemName,
        stars: Math.min(5, Math.max(1, Number(r.stars) || 1)),
        comment: r.comment ? String(r.comment).slice(0, 150) : undefined,
      }));
    }
    if (order.orderType === 'delivery' && deliveryRating && typeof deliveryRating === 'object') {
      const clamp = (n) => Math.min(5, Math.max(1, Number(n) || 1));
      payload.deliveryRating = {
        speed: clamp(deliveryRating.speed),
        packaging: clamp(deliveryRating.packaging),
        riderBehaviour: clamp(deliveryRating.riderBehaviour),
        comment: deliveryRating.comment ? String(deliveryRating.comment).slice(0, 200) : undefined,
      };
    }
    const review = await Review.create(payload);
    await Order.updateOne({ _id: orderId }, { $set: { isReviewed: true } });
    res.status(201).json(review);
  } catch (err) {
    next(err);
  }
}

const AUTO_FLAG_CATEGORIES = ['wrong_charge', 'never_arrived', 'foreign_object'];

export async function submitComplaint(req, res, next) {
  try {
    const { orderId, restaurantId, category, description, photos } = req.body;
    if (!orderId || !restaurantId || !category) {
      return res.status(400).json({ error: 'orderId, restaurantId, and category required' });
    }
    const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const descriptionTrimmed = description ? truncate(description, MAX_LENGTHS.complaintDescription) : undefined;
    const photoList = Array.isArray(photos) ? photos.filter((p) => typeof p === 'string') : [];
    const validPhotos = photoList
      .slice(0, MAX_LENGTHS.complaintPhotosMax)
      .map((p) => p.trim().slice(0, MAX_LENGTHS.complaintPhotoUrl))
      .filter((url) => {
        try {
          const u = new URL(url);
          return u.protocol === 'https:';
        } catch (_) {
          return false;
        }
      });
    const complaint = await Complaint.create({
      orderId,
      restaurantId,
      category: String(category).trim(),
      description: descriptionTrimmed || undefined,
      photos: validPhotos,
      status: 'open',
      autoFlagged: AUTO_FLAG_CATEGORIES.includes(String(category).toLowerCase()),
    });
    res.status(201).json(complaint);
  } catch (err) {
    next(err);
  }
}

export async function submitLead(req, res, next) {
  try {
    const { name, restaurantName, city, phone, email, tableCount, segment, source, sourcePage, currentSoftware } = req.body;
    if (!name && !restaurantName && !email) {
      return res.status(400).json({ error: 'At least one of name, restaurantName, or email required' });
    }
    const SEGMENTS = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'];
    const lead = await Lead.create({
      name: name ? String(name).trim().slice(0, 100) : undefined,
      restaurantName: restaurantName ? String(restaurantName).trim().slice(0, 100) : undefined,
      city: city ? String(city).trim().slice(0, 80) : undefined,
      phone: phone ? String(phone).trim().slice(0, 20) : undefined,
      email: email ? String(email).trim().slice(0, 100) : undefined,
      tableCount: tableCount != null ? Number(tableCount) : undefined,
      segment: SEGMENTS.includes(segment) ? segment : undefined,
      source: source ? String(source).trim().slice(0, 50) : undefined,
      sourcePage: sourcePage ? String(sourcePage).trim().slice(0, 60) : undefined,
      currentSoftware: currentSoftware ? String(currentSoftware).trim().slice(0, 40) : undefined,
      status: 'new',
    });
    res.status(201).json(lead);
  } catch (err) {
    next(err);
  }
}

export async function getCustomerHistory(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const phone = req.query.phone;
    const raw = phone != null ? String(phone).trim() : '';
    const normalized = raw ? normalizePhoneForLookup(raw) : '';
    if (!normalized) {
      return res.status(400).json({ error: 'Phone required' });
    }
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const orders = await Order.find({
      restaurantId,
      $or: [{ customerPhone: normalized }, { customerPhone: raw }],
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: thirtyDaysAgo },
    })
      .select('items createdAt')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();
    if (orders.length < 2) {
      return res.json({ items: [], orderCount: orders.length, lastOrderDays: null });
    }
    const lastOrder = orders[0];
    const lastOrderDate = lastOrder.createdAt ? new Date(lastOrder.createdAt) : null;
    const lastOrderDays = lastOrderDate
      ? Math.floor((Date.now() - lastOrderDate.getTime()) / (24 * 60 * 60 * 1000))
      : null;
    const items = (lastOrder.items || []).map((line) => ({
      name: line.name,
      price: line.price,
      menuItemId: line.menuItemId,
      qty: line.quantity || 1,
      variantKey: line.variantKey,
      variantLabel: line.variantLabel,
    }));
    const total = items.reduce((s, i) => s + (Number(i.price) || 0) * (i.qty || 1), 0);
    res.json({
      items,
      orderCount: orders.length,
      lastOrderDays,
      total: Math.round(total),
    });
  } catch (err) {
    next(err);
  }
}

export async function getUpsellPairings(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const itemId = req.query.itemId;
    if (!itemId) {
      return res.status(400).json({ error: 'itemId required' });
    }
    const limit = Math.min(10, Math.max(1, parseInt(req.query.limit, 10) || 3));
    const itemIdStr = itemId?.toString?.() ?? itemId;

    const restaurant = await Restaurant.findById(restaurantId).select('settings.upsell settings.smartFeatures plan segment').lean();
    // Switched off for this place (or everywhere) → no suggestions. `surface` is sent
    // by every current caller; an old cached app without it still obeys the main switch.
    if (!upsellOn(restaurant, req.query.surface)) return res.json([]);
    const upsellSettings = restaurant?.settings?.upsell || {};
    const excludedSet = new Set((upsellSettings.excludedItemIds || []).map((id) => id.toString()));
    const customPairings = upsellSettings.customPairings || [];
    const priorityItemIds = (upsellSettings.priorityItemIds || []).map((id) => id.toString());

    const customSuggestIds = customPairings
      .filter((p) => p.triggerItemId?.toString() === itemIdStr)
      .map((p) => p.suggestItemId?.toString())
      .filter((id) => id && !excludedSet.has(id) && id !== itemIdStr);

    let customItems = [];
    if (customSuggestIds.length > 0) {
      const found = await MenuItem.find({ restaurantId, _id: { $in: customSuggestIds }, isAvailable: { $ne: false } })
        .select('_id name price imageUrl').lean();
      const byId = new Map(found.map((m) => [m._id.toString(), m]));
      customItems = customSuggestIds.map((id) => byId.get(id)).filter(Boolean)
        .map((m) => ({ menuItemId: m._id, name: m.name, price: m.price, imageUrl: m.imageUrl }));
    }

    const customIdSet = new Set(customItems.map((c) => c.menuItemId.toString()));
    const remaining = limit - customItems.length;
    let coItems = [];
    if (remaining > 0) {
      const raw = await getTopPairings(restaurantId, itemId, limit + customItems.length);
      coItems = raw.filter((r) => {
        const rid = (r.menuItemId?.toString?.() ?? r.menuItemId);
        return !customIdSet.has(rid) && !excludedSet.has(rid);
      }).slice(0, remaining);
    }

    let result = [...customItems, ...coItems];

    // Food graph fallback — Day-1 pairings from Indian food taxonomy
    if (result.length < limit) {
      const usedIds = new Set(result.map((r) => r.menuItemId.toString()));
      usedIds.add(itemIdStr);
      const allMenuItems = await MenuItem.find({ restaurantId, isAvailable: { $ne: false } })
        .select('_id name category courseOrder price imageUrl').lean();
      const triggerItem = allMenuItems.find((m) => m._id.toString() === itemIdStr);
      if (triggerItem) {
        const fgItems = getFoodGraphPairings(triggerItem, allMenuItems, restaurant?.segment ?? null, limit - result.length);
        for (const fg of fgItems) {
          const fgId = fg.menuItemId.toString();
          if (!usedIds.has(fgId) && !excludedSet.has(fgId)) {
            result.push({ menuItemId: fg.menuItemId, name: fg.name, price: fg.price, imageUrl: fg.imageUrl });
            usedIds.add(fgId);
            if (result.length >= limit) break;
          }
        }
      }
    }

    if (result.length < limit && priorityItemIds.length > 0) {
      const usedIds = new Set(result.map((r) => r.menuItemId.toString()));
      usedIds.add(itemIdStr);
      const fillIds = priorityItemIds.filter((id) => !usedIds.has(id) && !excludedSet.has(id));
      if (fillIds.length > 0) {
        const fillItems = await MenuItem.find({ restaurantId, _id: { $in: fillIds.slice(0, limit - result.length) }, isAvailable: { $ne: false } })
          .select('_id name price imageUrl').lean();
        const byId = new Map(fillItems.map((m) => [m._id.toString(), m]));
        for (const id of fillIds) {
          if (result.length >= limit) break;
          const m = byId.get(id);
          if (m) result.push({ menuItemId: m._id, name: m.name, price: m.price, imageUrl: m.imageUrl });
        }
      }
    }

    const finalResult = result.slice(0, limit);
    const suggestedIds = finalResult.map((r) => r.menuItemId?.toString?.() ?? r.menuItemId).filter(Boolean);
    if (suggestedIds.length > 0) {
      const [hourlyMap, weekMap] = await Promise.all([
        getHourlyOrderCounts(restaurantId, [itemIdStr], suggestedIds),
        getWeekCounts(restaurantId, suggestedIds),
      ]);
      const menuItemExtras = await MenuItem.find({ restaurantId, _id: { $in: suggestedIds } })
        .select('_id isLimitedTime isTodaysSpecial isChefSpecial courseOrder limitedUntil')
        .lean();
      const extrasById = new Map(menuItemExtras.map((m) => [m._id.toString(), m]));
      const pushSlowMovers = restaurant?.settings?.upsell?.pushSlowMovers;
      for (const item of finalResult) {
        const idStr = item.menuItemId?.toString?.() ?? item.menuItemId;
        const orderCountLastHour = hourlyMap.get(idStr) ?? 0;
        const weekCount = weekMap.get(idStr) ?? 0;
        const coCount = item._coCount ?? 0;
        item.orderCountLastHour = orderCountLastHour;
        item.pairingStrength = computePairingStrength(orderCountLastHour, weekCount, coCount, pushSlowMovers);
        const extras = extrasById.get(idStr);
        if (extras) {
          item.isLimitedTime = extras.isLimitedTime ?? false;
          item.isTodaysSpecial = extras.isTodaysSpecial ?? false;
          item.isChefSpecial = extras.isChefSpecial ?? false;
          item.courseOrder = extras.courseOrder;
          if (extras.limitedUntil) item.limitedUntil = extras.limitedUntil;
        }
        delete item._coCount;
      }
    }

    res.json(finalResult);
  } catch (err) {
    next(err);
  }
}

export async function getUpsellCheckout(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const cartItemIds = req.query.cartItemIds;
    const ids = typeof cartItemIds === 'string' ? cartItemIds.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const limit = Math.min(12, Math.max(1, parseInt(req.query.limit, 10) || 6));
    const cartIdSet = new Set(ids);

    const restaurant = await Restaurant.findById(restaurantId).select('settings.upsell settings.smartFeatures plan segment').lean();
    // Switched off for this place (or everywhere) → no suggestions. `surface` is sent
    // by every current caller; an old cached app without it still obeys the main switch.
    if (!upsellOn(restaurant, req.query.surface)) return res.json([]);
    const upsellSettings = restaurant?.settings?.upsell || {};
    const excludedSet = new Set((upsellSettings.excludedItemIds || []).map((id) => id.toString()));
    const customPairings = upsellSettings.customPairings || [];
    const priorityItemIds = (upsellSettings.priorityItemIds || []).map((id) => id.toString());

    const customSuggestIds = [];
    for (const p of customPairings) {
      const tId = p.triggerItemId?.toString();
      const sId = p.suggestItemId?.toString();
      if (tId && sId && cartIdSet.has(tId) && !cartIdSet.has(sId) && !excludedSet.has(sId) && !customSuggestIds.includes(sId)) {
        customSuggestIds.push(sId);
      }
    }

    let customItems = [];
    if (customSuggestIds.length > 0) {
      const found = await MenuItem.find({ restaurantId, _id: { $in: customSuggestIds }, isAvailable: { $ne: false } })
        .select('_id name price imageUrl').lean();
      const byId = new Map(found.map((m) => [m._id.toString(), m]));
      customItems = customSuggestIds.map((id) => byId.get(id)).filter(Boolean)
        .map((m) => ({ menuItemId: m._id, name: m.name, price: m.price, imageUrl: m.imageUrl }));
    }

    const customIdSet = new Set(customItems.map((c) => c.menuItemId.toString()));
    const remaining = limit - customItems.length;
    let coItems = [];
    if (remaining > 0) {
      const raw = await getCheckoutSuggestions(restaurantId, ids, limit + customItems.length);
      coItems = raw.filter((r) => {
        const rid = (r.menuItemId?.toString?.() ?? r.menuItemId);
        return !customIdSet.has(rid) && !excludedSet.has(rid);
      }).slice(0, remaining);
    }

    let result = [...customItems, ...coItems];

    // Build set of categories already represented in cart to avoid suggesting same-category items
    const cartMenuItems = await MenuItem.find({ restaurantId, _id: { $in: ids } })
      .select('_id category courseOrder').lean();
    const cartCategories = new Set(cartMenuItems.map((m) => m.category).filter(Boolean));

    // Helper: check if a suggestion shares a category with cart items
    const sharesCartCategory = (category) => category && cartCategories.has(category);

    // Filter co-occurrence results by category overlap
    if (cartCategories.size > 0 && result.length > 0) {
      const resultIds = result.map((r) => r.menuItemId?.toString?.() ?? r.menuItemId);
      const resultMenuItems = await MenuItem.find({ restaurantId, _id: { $in: resultIds } })
        .select('_id category').lean();
      const categoryById = new Map(resultMenuItems.map((m) => [m._id.toString(), m.category]));
      result = result.filter((r) => {
        const rId = r.menuItemId?.toString?.() ?? r.menuItemId;
        return !sharesCartCategory(categoryById.get(rId));
      });
    }

    // Food graph fallback — Day-1 checkout suggestions
    if (result.length < limit) {
      const usedIds = new Set([...result.map((r) => r.menuItemId.toString()), ...cartIdSet]);
      const allMenuItems = await MenuItem.find({ restaurantId, isAvailable: { $ne: false } })
        .select('_id name category courseOrder price imageUrl').lean();
      const cartItemRefs = allMenuItems.filter((m) => cartIdSet.has(m._id.toString()));
      const fgItems = getFoodGraphCheckoutSuggestions(cartItemRefs, allMenuItems, restaurant?.segment ?? null, limit - result.length);
      for (const fg of fgItems) {
        const fgId = fg.menuItemId.toString();
        if (!usedIds.has(fgId) && !excludedSet.has(fgId) && !sharesCartCategory(fg.category)) {
          result.push({ menuItemId: fg.menuItemId, name: fg.name, price: fg.price, imageUrl: fg.imageUrl });
          usedIds.add(fgId);
          if (result.length >= limit) break;
        }
      }
    }

    if (result.length < limit && priorityItemIds.length > 0) {
      const usedIds = new Set([...result.map((r) => r.menuItemId.toString()), ...cartIdSet]);
      const fillIds = priorityItemIds.filter((id) => !usedIds.has(id) && !excludedSet.has(id));
      if (fillIds.length > 0) {
        const fillItems = await MenuItem.find({ restaurantId, _id: { $in: fillIds.slice(0, limit - result.length) }, isAvailable: { $ne: false } })
          .select('_id name price imageUrl category').lean();
        const byId = new Map(fillItems.map((m) => [m._id.toString(), m]));
        for (const id of fillIds) {
          if (result.length >= limit) break;
          const m = byId.get(id);
          if (m && !sharesCartCategory(m.category)) result.push({ menuItemId: m._id, name: m.name, price: m.price, imageUrl: m.imageUrl });
        }
      }
    }

    const finalResult = result.slice(0, limit);
    const suggestedIds = finalResult.map((r) => r.menuItemId?.toString?.() ?? r.menuItemId).filter(Boolean);
    if (suggestedIds.length > 0) {
      const [hourlyMap, weekMap] = await Promise.all([
        getHourlyOrderCounts(restaurantId, ids, suggestedIds),
        getWeekCounts(restaurantId, suggestedIds),
      ]);
      const menuItemExtras = await MenuItem.find({ restaurantId, _id: { $in: suggestedIds } })
        .select('_id isLimitedTime isTodaysSpecial isChefSpecial courseOrder limitedUntil')
        .lean();
      const extrasById = new Map(menuItemExtras.map((m) => [m._id.toString(), m]));
      const pushSlowMovers = restaurant?.settings?.upsell?.pushSlowMovers;
      for (const item of finalResult) {
        const idStr = item.menuItemId?.toString?.() ?? item.menuItemId;
        const orderCountLastHour = hourlyMap.get(idStr) ?? 0;
        const weekCount = weekMap.get(idStr) ?? 0;
        const coCount = item._coCount ?? 0;
        item.orderCountLastHour = orderCountLastHour;
        item.pairingStrength = computePairingStrength(orderCountLastHour, weekCount, coCount, pushSlowMovers);
        const extras = extrasById.get(idStr);
        if (extras) {
          item.isLimitedTime = extras.isLimitedTime ?? false;
          item.isTodaysSpecial = extras.isTodaysSpecial ?? false;
          item.isChefSpecial = extras.isChefSpecial ?? false;
          item.courseOrder = extras.courseOrder;
          if (extras.limitedUntil) item.limitedUntil = extras.limitedUntil;
        }
        delete item._coCount;
      }
    }

    res.json(finalResult);
  } catch (err) {
    next(err);
  }
}

export async function getComboProgress(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const cartItemIds = req.query.cartItemIds;
    const ids = typeof cartItemIds === 'string' ? cartItemIds.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (ids.length === 0) return res.json({ combos: [] });

    const cartQtyById = ids.reduce((acc, id) => {
      acc[id] = (acc[id] || 0) + 1;
      return acc;
    }, {});
    // getActiveComboOffers rather than a raw date query: it already applies
    // isOfferLiveNow, so a combo inside a happy-hour window stops appearing in the
    // cart banner outside it — matching the menu strip, which reads the same filter.
    const comboOffers = await getActiveComboOffers(restaurantId);

    if (comboOffers.length === 0) return res.json({ combos: [] });

    const allItemIds = new Set();
    for (const offer of comboOffers) {
      for (const ci of offer.comboItems || []) {
        allItemIds.add(ci.itemId.toString());
      }
    }
    const menuItems = await MenuItem.find({ _id: { $in: [...allItemIds] } })
      .select('_id name price imageUrl').lean();
    const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
    // Price combo items at their live price, not their list price. A dish under a
    // happy-hour override is cheaper right now, so the combo saves less than the
    // menu card suggests — quoting the list figure here advertised a saving the
    // bill never delivered, and disagreed with the menu strip on the same combo.
    const comboPriceOverrides = await getActivePriceOverrides(restaurantId);
    const livePrice = (m, idStr) => {
      const base = Number(m?.price) || 0;
      const ov = comboPriceOverrides.get(idStr);
      return ov != null && ov < base ? ov : base;
    };

    const combos = [];
    for (const offer of comboOffers) {
      const inCart = [];
      const missing = [];
      let sumIndividual = 0;

      for (const ci of offer.comboItems || []) {
        const idStr = ci.itemId.toString();
        const m = byId.get(idStr);
        const price = livePrice(m, idStr);
        const requiredQty = ci.qty || 1;
        sumIndividual += price * requiredQty;
        const haveQty = cartQtyById[idStr] || 0;

        if (haveQty >= requiredQty) {
          inCart.push({ id: idStr, name: ci.name || m?.name || '', price, imageUrl: m?.imageUrl || null, qty: requiredQty });
        } else {
          const needMore = requiredQty - haveQty;
          missing.push({ id: idStr, name: ci.name || m?.name || '', price, imageUrl: m?.imageUrl || null, requiredQty: needMore });
        }
      }

      if (inCart.length === 0) continue;

      combos.push({
        offerId: offer._id,
        label: offer.label,
        comboPrice: offer.comboPrice,
        inCart,
        missing,
        savings: Math.max(0, sumIndividual - (offer.comboPrice || 0)),
        isComplete: missing.length === 0,
      });
    }

    res.json({ combos });
  } catch (err) {
    next(err);
  }
}

/**
 * Pre-checkout deliverability check. POST /api/v1/public/check-delivery/:restaurantId
 * Body: { pinCode, lat?, lng? }
 */
export async function checkDelivery(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { pinCode, lat, lng } = req.body || {};
    if (!pinCode || String(pinCode).trim().length !== 6) {
      return res.status(400).json({ error: 'pinCode required (6 digits)' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings location segment')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const allowed = restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen';
    if (!allowed) {
      return res.status(400).json({ deliverable: false, message: 'Delivery not enabled', deliveryCharge: 0, surcharge: 0, totalDeliveryFee: 0, estimatedMinutes: null });
    }
    const customerCoords = lat != null && lng != null ? [Number(lng), Number(lat)] : null;
    const result = await validateDeliverability(restaurant, String(pinCode).trim(), customerCoords, {
      prepMinutes: restaurant?.settings?.avgPrepMinutes ?? 8,
    });
    res.json({
      deliverable: result.deliverable,
      deliveryCharge: result.deliveryCharge,
      surcharge: result.surcharge,
      totalDeliveryFee: result.totalDeliveryFee,
      estimatedMinutes: result.estimatedMinutes ?? null,
      message: result.message ?? null,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Pin-code to lat/lng (India). Public, no auth.
 * GET /api/v1/public/geocode-pincode/:pincode
 */
export async function geocodePincode(req, res, next) {
  try {
    const { pincode } = req.params;
    if (!pincode || String(pincode).length !== 6) {
      return res.status(400).json({ error: 'Invalid pincode (must be 6 digits)' });
    }
    const result = geocodePinCodeService(pincode.trim());
    if (!result) {
      return res.status(404).json({ error: 'Pincode not found' });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
}

const UPSELL_TYPE_ALIASES = { impression: 'shown', conversion: 'accepted' };

/** Fire-and-forget upsell tracking for analytics. */
export async function trackUpsell(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { triggerItemId, suggestedItemId, source } = req.body || {};
    // The Fast POS used to send impression/conversion, which this refused with a
    // 400 on every event — so POS upsells never reached analytics. The client is
    // fixed; the aliases keep already-loaded/cached bundles counting too.
    const type = UPSELL_TYPE_ALIASES[req.body?.type] || req.body?.type;
    if (!type || !['shown', 'accepted', 'dismissed'].includes(type)) {
      return res.status(400).json({ error: 'type must be one of: shown, accepted, dismissed' });
    }
    const restaurant = await Restaurant.exists({ _id: restaurantId });
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    await UpsellEvent.create({
      restaurantId,
      type,
      triggerItemId: triggerItemId || undefined,
      suggestedItemId: suggestedItemId || undefined,
      source: ['pairing', 'checkout_upsell', 'size_nudge', 'waiter', 'sling_coach'].includes(source) ? source : 'pairing',
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

/** Customer PWA: notify floor staff / manager. */
export async function callStaff(req, res, next) {
  try {
    const { tableSessionId, type } = req.body || {};
    if (!tableSessionId || !['waiter', 'assistance'].includes(type)) {
      return res.status(400).json({ error: 'tableSessionId and type (waiter|assistance) required' });
    }
    const session = await TableSession.findOne({ _id: tableSessionId, endedAt: null })
      .populate('tableId', 'tableNumber label')
      .lean();
    if (!session) return res.status(404).json({ error: 'Session not found' });
    const restaurantId = session.restaurantId;
    // #308: persist the call so it survives a refresh and a shift change.
    // Before this, a waiter call was a socket event nothing listened for plus a
    // notification row — 27 of La Tinns' calls were raised and every one went
    // unread, because the floor has no reason to be looking at the bell.
    //
    // Gated: with the flag off nothing is stamped, so switching it on at a store
    // starts clean rather than surfacing a call from three hours ago. Stamping
    // is best-effort — a diner's call must never 500 because this write failed.
    const assistRestaurant = await Restaurant.findById(restaurantId).select('flags.assistAlerts').lean();
    const assistOn = assistRestaurant?.flags?.assistAlerts === true;
    if (assistOn) {
      try {
        await TableSession.updateOne(
          { _id: session._id, restaurantId, endedAt: null },
          { $set: { assistanceRequestedAt: new Date(), assistanceType: type } },
        );
      } catch (e) {
        console.error('[assist] stamp failed', e);
      }
    }
    const tableNum = session.tableId?.tableNumber ?? session.tableId?.label ?? '?';
    const io = req.app.get('io');
    const payload = {
      type: 'staff_call',
      callType: type,
      tableSessionId: String(tableSessionId),
      tableNumber: tableNum,
      restaurantId: String(restaurantId),
      at: new Date().toISOString(),
    };
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('staff:call', payload);
      // #308: the spot map and Fast POS poll, but a diner waving at a screen
      // deserves better than the next poll tick.
      if (assistOn) emitToBoards(io, restaurantId, 'table:updated', { tableId: String(session.tableId?._id ?? session.tableId) });
    }
    try {
      await createNotification(io, {
        restaurantId, type: 'waiter_call',
        title: `${payload.callType === 'assistance' ? 'Assistance' : 'Waiter'} call — Table ${payload.tableNumber}`,
        severity: 'high',
        refType: 'session', refId: payload.tableSessionId,
        deepLink: `/qsr-pos?highlight=${payload.tableNumber}`,
        meta: { ...payload },
      });
    } catch (e) { console.error('[notif] staff:call', e); }
    // Web push is now fired centrally by createNotification above.
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function resolveCounter(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('name isSuspended').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const table = await getOrCreateCounterTable(restaurantId);
    res.json({ tableToken: table.qrToken, tableId: table._id, restaurantName: restaurant.name });
  } catch (err) {
    next(err);
  }
}

export async function getQueuePosition(req, res, next) {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId).select('restaurantId tokenNumber status orderType').lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.orderType !== 'counter' || !order.tokenNumber) {
      return res.json({ position: 0, estimatedMinutes: 0 });
    }

    const r = await Restaurant.findById(order.restaurantId).select('settings.timezone').lean();
    const tz = r?.settings?.timezone || 'Asia/Kolkata';
    const qp = await getCounterQueuePosition(order.restaurantId, order.tokenNumber, tz);
    res.json(qp);
  } catch (err) {
    next(err);
  }
}

export async function getOrderingFlow(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.guidedFlow settings.orderingFlow isSuspended')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const gf = restaurant.settings?.guidedFlow;

    if (!gf || !gf.enabled) {
      const legacy = restaurant.settings?.orderingFlow;
      if (legacy?.mode === 'guided' && legacy.decisionTree?.length) {
        return res.json(legacy);
      }
      return res.json({ enabled: false });
    }

    const rid = restaurant._id;
    const allItemIds = (gf.nodes || []).flatMap((n) => n.menuItemIds || []);

    const items = allItemIds.length > 0
      ? await MenuItem.find({
          _id: { $in: allItemIds },
          restaurantId: rid,
          isAvailable: true,
        })
          .select('name price imageUrl isVeg category priceVariants')
          .lean()
      : [];

    const itemMap = new Map(items.map((it) => [it._id.toString(), it]));

    const resolvedNodes = (gf.nodes || []).map((node) => {
      if (node.menuItemIds && node.menuItemIds.length > 0) {
        const resolvedItems = node.menuItemIds
          .map((id) => itemMap.get(id.toString()))
          .filter(Boolean)
          .map((it) => ({
            _id: it._id,
            name: it.name,
            price: it.price,
            imageUrl: it.imageUrl || null,
            isVeg: it.isVeg ?? true,
            priceVariants: it.priceVariants,
          }));
        return {
          id: node.id,
          label: node.label,
          imageUrl: node.imageUrl || null,
          items: resolvedItems,
        };
      }
      return {
        id: node.id,
        label: node.label,
        imageUrl: node.imageUrl || null,
        children: node.children || [],
      };
    });

    res.json({
      enabled: true,
      rootChildren: gf.rootChildren || [],
      nodes: resolvedNodes,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPublicComboTemplates(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const ComboTemplate = (await import('../models/ComboTemplate.js')).default;
    const templates = await ComboTemplate.find({ restaurantId, isActive: true }).lean();
    res.json(templates);
  } catch (err) {
    next(err);
  }
}

/**
 * Public offer validate endpoint — lets the customer see the discount before placing the order.
 * POST /public/restaurants/:restaurantId/offers/validate
 * Body: { code: string, items: [{menuItemId, quantity, price}], subtotal: number }
 * Response: { ok: true, label, discountAmount } | 400 { error }
 *
 * resolveAppliedOffer is the ONLY discount math authority. The actual place-order
 * call re-validates server-side — never trust the client discount number.
 */
export async function validateOffer(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { code, items, subtotal } = req.body || {};

    if (!code || typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ error: 'Offer code is required' });
    }

    const { appliedOffer } = await resolveAppliedOffer({
      restaurantId,
      offerCode: code.trim(),
      items: Array.isArray(items) ? items : [],
      subtotal: Number(subtotal) || 0,
    });

    return res.json({
      ok: true,
      label: appliedOffer.label,
      discountAmount: appliedOffer.discountAmount,
    });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  }
}

/**
 * Public kiosk-config endpoint — the unauthenticated tablet reads this on boot to
 * know how to behave (payment mode, which order types to offer, whether to ask
 * for name/phone, idle-reset timeout). Never include `exitPinHash` or any pin
 * material — pin verification itself is a separate public endpoint
 * (`verifyKioskExitPin` below) that only ever returns a boolean verdict.
 * GET /public/restaurants/:restaurantId/kiosk-config
 */
/**
 * POST /public/restaurants/:restaurantId/orders/:orderId/contact  Body: { phone, name? }
 * Attach a customer's phone (+ name when blank) to an already-placed order, so a
 * customer who skipped their number can still bank loyalty points (credited on
 * settle by the order's customerPhone). Never overwrites an existing name.
 */
export async function attachOrderContact(req, res, next) {
  try {
    const { restaurantId, orderId } = req.params;
    const { phone, name } = req.body || {};
    if (!phone || !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    }
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    order.customerPhone = String(phone).trim().slice(0, 20);
    if (name && String(name).trim() && !order.customerName) {
      order.customerName = String(name).trim().slice(0, 100);
    }
    await order.save();
    // Save the customer too (Customers page), counting the order unless it is
    // still awaiting approval / prepayment or was cancelled.
    if (!order.customerId) {
      await attributeOrderToCustomer(order, {
        countOrder: !['pending_approval', 'payment_pending', 'cancelled', 'rejected'].includes(order.status),
      });
    }
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getKioskConfig(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('name plan flags.kioskScreenLock settings.kiosk settings.serviceModel settings.selfOrderQr settings.loyalty settings.whatsappOrderAlerts').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // Self-order QR payment mode + experience are surfaced even when the tablet
    // kiosk is off, because the counter self-order route (customer phones) reads
    // them independently.
    const selfOrderPaymentMode = restaurant.settings?.selfOrderQr?.paymentMode ?? 'counter';
    const selfOrderExperience = restaurant.settings?.selfOrderQr?.experience ?? 'standard';
    // "Decide for me" chips: which are available for this store.
    const moodEnabled = hasPlanFeature(restaurant, 'mood');
    const repeatCustomerEnabled = hasPlanFeature(restaurant, 'repeatCustomer');
    const moodPresets = PRD_MOODS.map((m) => ({ mood: m, label: MOOD_LABELS[m] || m }));
    // Post-order engagement flags.
    const loyaltyEnabled = hasPlanFeature(restaurant, 'loyaltyProgram') && restaurant.settings?.loyalty?.enabled === true;
    const loyaltyEarnPer100 = restaurant.settings?.loyalty?.earnPointsPer100 ?? 0;
    const loyaltyRedeemPerPoint = restaurant.settings?.loyalty?.redeemValuePerPoint ?? 0;
    const loyaltyMinRedeem = restaurant.settings?.loyalty?.minRedeemPoints ?? 0;
    const whatsappAlertsEnabled = restaurant.settings?.whatsappOrderAlerts === true;
    const marketingOptInEnabled = hasPlanFeature(restaurant, 'marketingKit');
    const engagement = { loyaltyEnabled, loyaltyEarnPer100, loyaltyRedeemPerPoint, loyaltyMinRedeem, whatsappAlertsEnabled, marketingOptInEnabled };

    const kiosk = restaurant.settings?.kiosk;
    if (!kiosk?.enabled || !hasPlanFeature(restaurant, 'kioskMode')) {
      return res.json({ enabled: false, selfOrderPaymentMode, selfOrderExperience, moodEnabled, repeatCustomerEnabled, moodPresets, ...engagement });
    }

    res.json({
      enabled: true,
      paymentMode: kiosk.paymentMode ?? 'counter',
      selfOrderPaymentMode,
      selfOrderExperience,
      moodEnabled,
      repeatCustomerEnabled,
      moodPresets,
      ...engagement,
      orderTypes: {
        dineIn: kiosk.orderTypes?.dineIn ?? true,
        takeaway: kiosk.orderTypes?.takeaway ?? true,
      },
      askName: kiosk.askName ?? true,
      askPhone: kiosk.askPhone ?? true,
      autoResetSeconds: kiosk.autoResetSeconds ?? 15,
      screenLock: restaurant.flags?.kioskScreenLock === true,
      brandColor: kiosk.brandColor ?? null, // hex — attract bg + kiosk accents
      backgroundImageUrl: kiosk.backgroundImageUrl ?? null, // attract-screen graphic
      dineInLabel: restaurant.settings?.serviceModel?.dineInLabel ?? 'Dine-in',
      // AttractScreen shows this in place of the generic "Welcome" — nested
      // to match the `restaurant` shape KioskApp already passes through.
      restaurant: { name: restaurant.name },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Public: verify a staff exit PIN entered on the (unauthenticated) kiosk
 * tablet, so a staff member can leave kiosk mode without their own login.
 * Compares against the bcrypt hash only — the hash itself must never reach
 * the client, only the boolean verdict. Rate-limited in public.routes.js as a
 * brute-force guard on a 4-digit pin (10k combinations).
 * POST /public/restaurants/:restaurantId/kiosk/verify-exit-pin
 */
export async function verifyKioskExitPin(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const pin = req.body?.pin;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.kiosk.exitPinHash')
      .lean();
    const hash = restaurant?.settings?.kiosk?.exitPinHash;
    // Async: compareSync held the one event loop for the whole hash.
    const ok = !!hash && typeof pin === 'string' && await bcrypt.compare(pin, hash);
    res.json({ ok });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /public/site-stats — the marketing site's live "orders processed" and
 * "bills generated". Totals only; cached server-side (siteStats.service.js) and
 * for a minute at the edge/browser, which matches how often the site polls.
 */
export async function getSiteStats(req, res, next) {
  try {
    const stats = await getSiteStatsCached();
    res.set('Cache-Control', 'public, max-age=60');
    res.json(stats);
  } catch (err) {
    next(err);
  }
}
