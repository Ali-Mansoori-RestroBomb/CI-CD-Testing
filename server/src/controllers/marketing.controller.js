import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import MarketingScan from '../models/MarketingScan.js';
import MarketingReview from '../models/MarketingReview.js';
import Voucher from '../models/Voucher.js';
import Lead from '../models/Lead.js';
import { normalizeShortCode } from '../utils/shortCode.js';
import { generateReplyDrafts } from '../services/marketingReview.service.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';
import { refreshGoogleData, getGoogleSnapshot } from '../services/places.service.js';
import MarketingBroadcast from '../models/MarketingBroadcast.js';
import {
  audienceCounts,
  generateBroadcastDraft,
  isInstanceConnected,
  runBroadcast,
  broadcastsThisMonth,
  resolveAudience,
} from '../services/marketingCampaign.service.js';
import { generateMarketingQrPdf, marketingLinks } from '../services/marketingQr.service.js';
import MarketingContentPlan from '../models/MarketingContentPlan.js';
import MenuItem from '../models/MenuItem.js';
import { generateContentCalendar, currentMonthKey } from '../services/marketingSocial.service.js';
import MarketingEvent from '../models/MarketingEvent.js';
import CateringLead from '../models/CateringLead.js';
import {
  generateEventInvite,
  generateEventPosterPdf,
  eventRsvpUrl,
  EVENT_TEMPLATES,
} from '../services/marketingEvents.service.js';

/** IST calendar-day key + its UTC start instant. */
function ymdIST(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}
function istDayStart(ymd = ymdIST()) {
  return new Date(`${ymd}T00:00:00+05:30`);
}

/** Test seam — swap the reply generator so tests never call Claude. */
let _generateReplies = generateReplyDrafts;
export function _setReplyGenForTests(fn) {
  _generateReplies = fn || generateReplyDrafts;
}

/** Test seams for campaigns — never hit Claude/WhatsApp/timers in tests. */
let _broadcastDraft = generateBroadcastDraft;
let _isConnected = isInstanceConnected;
let _runBroadcast = runBroadcast;
export function _setCampaignForTests({ draft, isConnected, run } = {}) {
  _broadcastDraft = draft || generateBroadcastDraft;
  _isConnected = isConnected || isInstanceConnected;
  _runBroadcast = run || runBroadcast;
}

async function loadRestaurant(req, res) {
  const restaurant = await Restaurant.findById(req.params.restaurantId)
    .select('name slug plan flags settings.marketing settings.timezone settings.businessDayStart settings.smartFeatures owner.phone owner.email owner.name city pincode location')
    .lean();
  if (!restaurant) {
    res.status(404).json({ error: 'Restaurant not found' });
    return null;
  }
  return restaurant;
}

export async function getStats(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const rid = restaurant._id;
    const todayStart = istDayStart();
    const weekStart = new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);
    const today = ymdIST();

    const [scansToday, scansWeek, reviewsToday, reviewsWeek, clicksToday, clicksWeek,
      customers, optIns, vouchersIssued, vouchersRedeemed, followsClaimed] = await Promise.all([
      MarketingScan.countDocuments({ restaurantId: rid, createdAt: { $gte: todayStart } }),
      MarketingScan.countDocuments({ restaurantId: rid, createdAt: { $gte: weekStart } }),
      MarketingReview.countDocuments({ restaurantId: rid, ymdIST: today }),
      MarketingReview.countDocuments({ restaurantId: rid, createdAt: { $gte: weekStart } }),
      MarketingReview.countDocuments({ restaurantId: rid, ymdIST: today, googleClicked: true }),
      MarketingReview.countDocuments({ restaurantId: rid, createdAt: { $gte: weekStart }, googleClicked: true }),
      Customer.countDocuments({ restaurantId: rid }),
      WhatsappOptIn.countDocuments({ restaurantId: rid, status: 'in' }),
      Voucher.countDocuments({ restaurantId: rid }),
      Voucher.countDocuments({ restaurantId: rid, status: 'used' }),
      Voucher.countDocuments({ restaurantId: rid, source: 'follow' }),
    ]);

    const google = await getGoogleSnapshot(restaurant);
    const m = restaurant.settings?.marketing || {};

    return res.json({
      today: { scans: scansToday, reviews: reviewsToday, googleClicks: clicksToday },
      week: { scans: scansWeek, reviews: reviewsWeek, googleClicks: clicksWeek },
      totals: { customers, optIns, vouchersIssued, vouchersRedeemed, followsClaimed },
      google: google ? { rating: google.rating, reviewCount: google.reviewCount, fetchedAt: google.fetchedAt } : null,
      todaySpecial: m.todaySpecial?.text ? m.todaySpecial : null,
      links: marketingLinks(restaurant),
      setup: {
        googleLinked: !!m.googleReviewUrl,
        placeIdSet: !!m.googlePlaceId,
        instagramSet: !!m.instagramHandle,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function listReviews(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 20;
    const [reviews, total, google] = await Promise.all([
      MarketingReview.find({ restaurantId: restaurant._id })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      MarketingReview.countDocuments({ restaurantId: restaurant._id }),
      getGoogleSnapshot(restaurant),
    ]);
    return res.json({
      reviews,
      total,
      page,
      googleReviews: google?.recentReviews || [],
      googleFetchedAt: google?.fetchedAt || null,
    });
  } catch (err) {
    next(err);
  }
}

export async function replyDraft(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { reviewText, rating, authorName } = req.body || {};
    if (!reviewText || !String(reviewText).trim()) {
      return res.status(400).json({ error: 'reviewText required' });
    }
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) {
      return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    }
    let replies;
    try {
      replies = await _generateReplies({
        restaurantName: restaurant.name,
        reviewText: String(reviewText).trim().slice(0, 1200),
        rating: rating != null ? Number(rating) : undefined,
        authorName: authorName ? String(authorName).trim().slice(0, 80) : undefined,
        persona: restaurant.settings?.marketing?.aiPersona || 'standard',
      });
    } catch (aiErr) {
      console.error('[marketing] reply draft failed:', aiErr.message);
      return res.status(503).json({ error: 'Reply writer is busy, please try again' });
    }
    return res.json({ replies });
  } catch (err) {
    next(err);
  }
}

export async function lookupVoucher(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const code = normalizeShortCode(req.params.code);
    const voucher = await Voucher.findOne({ restaurantId: restaurant._id, code }).lean();
    if (!voucher) return res.status(404).json({ error: 'Voucher not found' });
    return res.json({ voucher });
  } catch (err) {
    next(err);
  }
}

export async function redeemVoucher(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const code = normalizeShortCode(req.params.code);
    const voucher = await Voucher.findOneAndUpdate(
      { restaurantId: restaurant._id, code, status: 'active', expiresAt: { $gt: new Date() } },
      {
        $set: {
          status: 'used',
          redeemedAt: new Date(),
          redeemedBy: {
            userId: mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : undefined,
            name: req.user?.name || '',
          },
        },
      },
      { new: true }
    ).lean();
    if (!voucher) {
      const exists = await Voucher.findOne({ restaurantId: restaurant._id, code }).lean();
      if (!exists) return res.status(404).json({ error: 'Voucher not found' });
      return res.status(409).json({
        error: exists.status === 'used' ? 'Voucher already used' : 'Voucher expired',
        voucher: exists,
      });
    }
    return res.json({ voucher });
  } catch (err) {
    next(err);
  }
}

const SETTINGS_WHITELIST = [
  'googleReviewUrl',
  'googlePlaceId',
  'instagramHandle',
  'followRewardEnabled',
  'followRewardText',
  'followRewardExpiryDays',
  'avgSpendPerVisit',
  'dailyGoogleTarget',
  'reviewDailyCap',
  'menuTheme',
  'menuAccent',
  'winback',
  'aiPersona',
  'scratchTiers',
  'rewardBuild',
];
const REWARD_MODES = ['custom', 'free_item', 'percent', 'flat', 'bogo'];
const sanitizeRewardSlot = (s = {}) => ({
  mode: REWARD_MODES.includes(s.mode) ? s.mode : 'custom',
  itemId: String(s.itemId ?? '').slice(0, 64),
  itemName: String(s.itemName ?? '').trim().slice(0, 120),
  amt: String(s.amt ?? '').slice(0, 12),
  minBill: String(s.minBill ?? '').slice(0, 12),
});
const AI_PERSONAS = ['standard', 'shayar', 'filmy', 'nawabi', 'tapori'];
const MENU_THEMES = ['lively', 'royal', 'fresh'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export async function patchSettings(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const updates = {};
    for (const key of SETTINGS_WHITELIST) {
      if (!(key in (req.body || {}))) continue;
      let value = req.body[key];
      if (key === 'followRewardEnabled') value = value === true;
      else if (key === 'menuTheme') {
        if (!MENU_THEMES.includes(value)) continue;
      }
      else if (key === 'menuAccent') {
        value = String(value ?? '').trim();
        if (value !== '' && !HEX_COLOR.test(value)) continue;
      }
      else if (key === 'dailyGoogleTarget' || key === 'reviewDailyCap') {
        value = Math.max(0, Math.min(1000, parseInt(value, 10) || 0));
      }
      else if (key === 'followRewardExpiryDays') {
        value = Math.max(1, Math.min(365, parseInt(value, 10) || 30));
      }
      else if (key === 'avgSpendPerVisit') {
        value = Math.max(0, Math.min(100000, parseInt(value, 10) || 0));
      }
      else if (key === 'aiPersona') {
        if (!AI_PERSONAS.includes(value)) continue;
      }
      else if (key === 'scratchTiers') {
        const t = req.body.scratchTiers || {};
        value = {
          luckyText: String(t.luckyText ?? '').trim().slice(0, 120),
          jackpotText: String(t.jackpotText ?? '').trim().slice(0, 120),
        };
      }
      else if (key === 'rewardBuild') {
        const rb = req.body.rewardBuild || {};
        value = {
          main: sanitizeRewardSlot(rb.main),
          lucky: sanitizeRewardSlot(rb.lucky),
          jackpot: sanitizeRewardSlot(rb.jackpot),
        };
      }
      else if (key === 'winback') {
        const w = req.body.winback || {};
        value = {
          enabled: w.enabled === true,
          days: Math.max(7, Math.min(120, parseInt(w.days, 10) || 30)),
          offerText: String(w.offerText ?? '').trim().slice(0, 200),
        };
      } else {
        value = String(value ?? '').trim().slice(0, 500);
        if (key === 'instagramHandle') value = value.replace(/^@/, '');
      }
      updates[`settings.marketing.${key}`] = value;
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: updates });
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function putSpecial(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const text = String(req.body?.text ?? '').trim().slice(0, 200);
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { 'settings.marketing.todaySpecial': { text, updatedAt: new Date() } } }
    );
    return res.json({ ok: true, todaySpecial: { text } });
  } catch (err) {
    next(err);
  }
}

export async function googleRefresh(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    try {
      const out = await refreshGoogleData(restaurant);
      return res.json(out);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  } catch (err) {
    next(err);
  }
}

export async function listBroadcasts(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const [broadcasts, counts, monthUsed, whatsappConnected] = await Promise.all([
      MarketingBroadcast.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).limit(20).lean(),
      audienceCounts(restaurant._id),
      broadcastsThisMonth(restaurant._id),
      _isConnected(restaurant),
    ]);
    const cap = restaurant.settings?.marketing?.broadcastMonthlyCap ?? 4;
    return res.json({
      broadcasts,
      audienceCounts: counts,
      monthUsed,
      monthlyCap: cap,
      whatsappConnected,
      winback: restaurant.settings?.marketing?.winback || { enabled: false, days: 30, offerText: '' },
    });
  } catch (err) {
    next(err);
  }
}

export async function draftBroadcast(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    const { goal, offerText } = req.body || {};
    try {
      const message = await _broadcastDraft({
        restaurantName: restaurant.name,
        goal: goal ? String(goal).trim().slice(0, 200) : '',
        offerText: offerText ? String(offerText).trim().slice(0, 200) : '',
      });
      return res.json({ message });
    } catch (aiErr) {
      console.error('[marketing] broadcast draft failed:', aiErr.message);
      return res.status(503).json({ error: 'Writer is busy, please try again' });
    }
  } catch (err) {
    next(err);
  }
}

export async function createBroadcast(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { audience, message } = req.body || {};
    if (!['all', 'regulars', 'lapsed'].includes(audience)) {
      return res.status(400).json({ error: 'audience must be all, regulars or lapsed' });
    }
    const text = String(message || '').trim();
    if (!text || text.length > 1000) return res.status(400).json({ error: 'message required (max 1000 chars)' });

    if (!(await _isConnected(restaurant))) {
      return res.status(409).json({ error: 'Connect your WhatsApp first', code: 'whatsapp_not_connected' });
    }
    const cap = restaurant.settings?.marketing?.broadcastMonthlyCap ?? 4;
    const used = await broadcastsThisMonth(restaurant._id);
    if (used >= cap) {
      return res.status(429).json({ error: `Monthly broadcast limit reached (${cap})` });
    }
    const targeted = (await resolveAudience(restaurant._id, audience)).length;
    if (!targeted) return res.status(400).json({ error: 'No opted-in customers in that audience yet' });

    const broadcast = await MarketingBroadcast.create({
      restaurantId: restaurant._id,
      audience,
      message: text,
      counts: { targeted },
      createdBy: {
        userId: mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : undefined,
        name: req.user?.name || '',
      },
    });
    // Long-running (anti-ban gaps) — intentionally NOT awaited.
    _runBroadcast(broadcast._id);
    return res.status(202).json({ broadcastId: broadcast._id, targeted });
  } catch (err) {
    next(err);
  }
}

let _generateInvite = generateEventInvite;
export function _setInviteGenForTests(fn) {
  _generateInvite = fn || generateEventInvite;
}

export async function createEvent(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { template, title, eventDate, details } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title required' });
    const when = new Date(eventDate);
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'valid eventDate required' });
    const tpl = Object.keys(EVENT_TEMPLATES).includes(template) ? template : 'custom';

    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });

    const event = await MarketingEvent.create({
      restaurantId: restaurant._id,
      template: tpl,
      title: String(title).trim().slice(0, 120),
      eventDate: when,
      details: details ? String(details).trim().slice(0, 500) : '',
    });
    let inviteText = '';
    try {
      inviteText = await _generateInvite({
        restaurant,
        template: tpl,
        title: event.title,
        eventDate: when,
        details: event.details,
        persona: restaurant.settings?.marketing?.aiPersona || 'standard',
      });
    } catch (aiErr) {
      console.error('[marketing] event invite failed:', aiErr.message);
      inviteText = `${event.title} at ${restaurant.name}! Join us — RSVP here: {RSVP_LINK}`;
    }
    inviteText = inviteText.replace('{RSVP_LINK}', eventRsvpUrl(restaurant, event._id));
    event.inviteText = inviteText.slice(0, 1200);
    await event.save();
    return res.status(201).json({ event: event.toObject(), rsvpUrl: eventRsvpUrl(restaurant, event._id) });
  } catch (err) {
    next(err);
  }
}

export async function listEvents(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const events = await MarketingEvent.find({ restaurantId: restaurant._id }).sort({ eventDate: -1 }).limit(20).lean();
    return res.json({
      events: events.map((e) => ({
        ...e,
        going: (e.rsvps || []).reduce((s, r) => s + (r.people || 1), 0),
        rsvpUrl: eventRsvpUrl(restaurant, e._id),
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function eventPosterPdf(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const event = await MarketingEvent.findOne({ _id: req.params.eventId, restaurantId: restaurant._id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found' });
    const buffer = await generateEventPosterPdf(restaurant, event);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=event-poster.pdf`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function announceEvent(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const event = await MarketingEvent.findOne({ _id: req.params.eventId, restaurantId: restaurant._id });
    if (!event) return res.status(404).json({ error: 'Event not found' });
    if (!(await _isConnected(restaurant))) {
      return res.status(409).json({ error: 'Connect your WhatsApp first', code: 'whatsapp_not_connected' });
    }
    const cap = restaurant.settings?.marketing?.broadcastMonthlyCap ?? 4;
    const used = await broadcastsThisMonth(restaurant._id);
    if (used >= cap) return res.status(429).json({ error: `Monthly broadcast limit reached (${cap})` });
    const targeted = (await resolveAudience(restaurant._id, 'all')).length;
    if (!targeted) return res.status(400).json({ error: 'No opted-in customers yet' });
    const broadcast = await MarketingBroadcast.create({
      restaurantId: restaurant._id,
      audience: 'all',
      message: event.inviteText,
      counts: { targeted },
      createdBy: {
        userId: mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : undefined,
        name: req.user?.name || '',
      },
    });
    _runBroadcast(broadcast._id);
    event.status = 'announced';
    await event.save();
    return res.status(202).json({ broadcastId: broadcast._id, targeted });
  } catch (err) {
    next(err);
  }
}

export async function listCateringLeads(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const leads = await CateringLead.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).limit(50).lean();
    return res.json({ leads });
  } catch (err) {
    next(err);
  }
}

export async function updateCateringLead(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const status = req.body?.status === 'contacted' ? 'contacted' : 'new';
    const lead = await CateringLead.findOneAndUpdate(
      { _id: req.params.leadId, restaurantId: restaurant._id },
      { $set: { status } },
      { new: true }
    ).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    return res.json({ lead });
  } catch (err) {
    next(err);
  }
}

let _generateCalendar = generateContentCalendar;
export function _setCalendarGenForTests(fn) {
  _generateCalendar = fn || generateContentCalendar;
}

export async function getContentPlan(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const month = currentMonthKey();
    const plan = await MarketingContentPlan.findOne({ restaurantId: restaurant._id, month }).lean();
    return res.json({ month, plan: plan || null, persona: restaurant.settings?.marketing?.aiPersona || 'standard' });
  } catch (err) {
    next(err);
  }
}

export async function generateContentPlan(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    const { gatherContentInputs } = await import('../services/marketingContentInputs.js');
    const inputs = await gatherContentInputs(restaurant);
    if (!inputs.menu.dishes.length) return res.status(400).json({ error: 'Add your menu first — the calendar is built from your dishes' });
    let posts;
    try {
      posts = await _generateCalendar(inputs);
    } catch (aiErr) {
      console.error('[marketing] calendar generation failed:', aiErr.message);
      return res.status(503).json({ error: 'Calendar writer is busy, please try again' });
    }
    const month = currentMonthKey();
    const plan = await MarketingContentPlan.findOneAndUpdate(
      { restaurantId: restaurant._id, month },
      { $set: { posts, generatedAt: new Date() } },
      { new: true, upsert: true }
    ).lean();
    return res.json({ month, plan });
  } catch (err) {
    next(err);
  }
}

export async function markPostDone(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const index = parseInt(req.params.index, 10);
    if (Number.isNaN(index) || index < 0 || index > 11) return res.status(400).json({ error: 'Bad post index' });
    const posted = req.body?.posted === true;
    const month = currentMonthKey();
    const result = await MarketingContentPlan.updateOne(
      { restaurantId: restaurant._id, month },
      { $set: { [`posts.${index}.posted`]: posted } }
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'No plan for this month' });
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** GET /marketing/today — deterministic "Today's move": weather + festival + the
 *  plan post to publish + a weather-fit Today's Special + an optional WhatsApp nudge.
 *  No per-day AI spend; weather failures degrade to null. */
export async function todaysMove(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { getTodayWeather, cravingCategoriesFor } = await import('../services/marketingWeather.service.js');
    const { festivalOn } = await import('../services/marketingFestivals.js');

    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const weather = await getTodayWeather(restaurant); // null on any failure
    const festivalToday = festivalOn(todayStr);

    const month = currentMonthKey();
    const plan = await MarketingContentPlan.findOne({ restaurantId: restaurant._id, month }).lean();
    const posts = (plan?.posts || []).map((p, i) => ({ ...p, index: i }));
    const post = posts.find((p) => p.date === todayStr)
      || posts.find((p) => !p.posted)
      || posts[0] || null;

    let todaysSpecialSuggestion = null;
    if (weather) {
      const hints = cravingCategoriesFor(weather.band);
      const items = await MenuItem.find({ restaurantId: restaurant._id, isAvailable: { $ne: false } })
        .select('name category').limit(80).lean();
      const match = items.find((it) => {
        const hay = `${it.name} ${it.category || ''}`.toLowerCase();
        return hints.some((h) => hay.includes(h));
      });
      if (match) todaysSpecialSuggestion = { menuItemId: match._id, name: match.name, reason: `Fits today's ${weather.band} weather` };
    }

    let whatsappNudge = null;
    if (weather?.band === 'rain') {
      whatsappNudge = { audience: 'all', draft: `Baarish ka mood? Aaj garam-garam ${todaysSpecialSuggestion?.name || 'snacks'} + chai — ${restaurant.name} mein aa jao!` };
    } else if (festivalToday) {
      whatsappNudge = { audience: 'all', draft: `Happy ${festivalToday.name}! Aaj special hai ${restaurant.name} mein — family ko lao, celebrate karo.` };
    } else if (weather?.band === 'hot') {
      whatsappNudge = { audience: 'all', draft: `Garmi mein thanda-thanda! Aaj ${todaysSpecialSuggestion?.name || 'cold coffee'} ready hai — ${restaurant.name}.` };
    }

    return res.json({
      date: todayStr,
      weather: weather ? { band: weather.band, tempMax: weather.tempMax, precipProb: weather.precipProb } : null,
      festivalToday: festivalToday ? { name: festivalToday.name } : null,
      post,
      todaysSpecialSuggestion,
      whatsappNudge,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /marketing/competitors — Google Places competitor radar (you vs top-3
 *  nearby + reviews-to-overtake). Cached weekly; degrades to available:false. */
export async function competitorRadar(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const CompetitorCache = (await import('../models/MarketingCompetitorCache.js')).default;
    const WEEK = 7 * 86400000;
    const cached = await CompetitorCache.findOne({ restaurantId: restaurant._id }).lean();
    if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < WEEK) {
      return res.json({ ...cached.payload, fetchedAt: cached.fetchedAt });
    }

    const { resolveGeo } = await import('../services/marketingWeather.service.js');
    const { searchNearbyCompetitors, getGoogleSnapshot, buildCompetitorRadar } = await import('../services/places.service.js');
    const geo = await resolveGeo(restaurant);
    if (!geo) return res.json({ available: false });

    const snap = await getGoogleSnapshot(restaurant).catch(() => null);
    const you = snap && snap.rating != null ? { rating: snap.rating, count: snap.reviewCount ?? 0 } : null;

    const nearby = await searchNearbyCompetitors(geo.lat, geo.lng);
    const { topNearby, reviewsToOvertake } = buildCompetitorRadar(you, nearby, restaurant.name);

    const payload = { available: true, you, topNearby, reviewsToOvertake };
    await CompetitorCache.findOneAndUpdate(
      { restaurantId: restaurant._id },
      { $set: { payload, fetchedAt: new Date() } },
      { upsert: true },
    );
    return res.json({ ...payload, fetchedAt: new Date() });
  } catch (err) {
    next(err);
  }
}

export async function attribution(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { computeAttribution } = await import('../services/marketingReport.service.js');
    const data = await computeAttribution(restaurant);
    return res.json({ attribution: data });
  } catch (err) {
    next(err);
  }
}

export async function googleHealth(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const { computeGoogleHealth } = await import('../services/marketingReport.service.js');
    const health = await computeGoogleHealth(restaurant);
    if (!health) {
      const m = restaurant.settings?.marketing || {};
      return res.json({ health: null, reason: m.googlePlaceId ? 'not_fetched' : 'no_place_id' });
    }
    return res.json({ health });
  } catch (err) {
    next(err);
  }
}

export async function getQrPdf(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const buffer = await generateMarketingQrPdf(restaurant);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=my-qr-codes.pdf`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function upgradeRequest(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const interest = req.body?.interest ? String(req.body.interest).trim().slice(0, 120) : '';
    const note = req.body?.note ? String(req.body.note).trim().slice(0, 500) : '';
    const lead = await Lead.create({
      name: restaurant.owner?.name,
      restaurantName: restaurant.name,
      city: restaurant.city,
      phone: restaurant.owner?.phone,
      email: restaurant.owner?.email,
      source: 'upgrade_request',
      referredBy: restaurant._id,
      notes: [interest && `Interested in: ${interest}`, note].filter(Boolean).join(' — ') || 'Upgrade requested from Marketing Kit panel',
    });
    return res.status(201).json({ ok: true, leadId: lead._id });
  } catch (err) {
    next(err);
  }
}
