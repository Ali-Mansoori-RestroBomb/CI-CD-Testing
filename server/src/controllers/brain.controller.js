/**
 * Brain controller — pulse, Ask Your Restaurant, etc. Proxies to FastAPI brain service.
 */

import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import Restaurant from '../models/Restaurant.js';
import UpsellEvent from '../models/UpsellEvent.js';
import { brain } from '../services/brainClient.js';
import { checkAndIncrementBrainBudget } from '../services/brainBudget.js';
import { getTts, synthesizeCached } from '../services/voice/tts.instance.js';
import { getNoteForAsk } from '../services/chotu/notes.service.js';

/** Test seam: allows tests to stub the brain client without mocking the module. */
let _brain = brain;
export function __setBrainForTest(b) {
  _brain = b;
}

function assertOwnerAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (req.user.role !== 'owner' || req.user.restaurantId !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** Owner or manager for the same restaurant (Ask Your Restaurant). Pulse stays owner-only. */
function assertOwnerOrManagerAccess(req) {
  const restaurantId = req.params.restaurantId;
  const role = req.user.role;
  if ((role !== 'owner' && role !== 'manager') || req.user.restaurantId !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function askOwner(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { question, sessionId, conversationHistory, noteId, notebookContext } = req.body ?? {};
    if (!question || typeof question !== 'string') {
      return res.status(400).json({ error: 'question required' });
    }

    let selectedNote = null;

    if (noteId !== undefined && noteId !== null && noteId !== '') {
      if (typeof noteId !== 'string' || !/^[a-f\d]{24}$/i.test(noteId)) {
        return res.status(400).json({ error: 'Invalid noteId' });
      }

      selectedNote = await getNoteForAsk({
        restaurantId,
        staffId: req.user.id,
        noteId,
      });

      if (!selectedNote) {
        return res.status(404).json({ error: 'Note not found' });
      }
    }

    const restaurant = await Restaurant.findById(restaurantId).select('name segment plan').lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const planTier = restaurant.plan?.tier || 'starter';
    const brainBudget = await checkAndIncrementBrainBudget(restaurantId, planTier, 'llm');
    if (!brainBudget.allowed) {
      return res.status(429).json({
        error: 'Daily AI limit reached. Try again tomorrow or upgrade your plan.',
        code: 'BRAIN_BUDGET',
      });
    }

    const safeNotebookContext = {};

if (notebookContext && typeof notebookContext === 'object' && !Array.isArray(notebookContext)) {
  if (['aaj', 'more'].includes(notebookContext.active_view)) {
    safeNotebookContext.active_view = notebookContext.active_view;
  }

  if (typeof notebookContext.active_panel === 'string') {
    safeNotebookContext.active_panel = notebookContext.active_panel.slice(0, 80);
  }

  if (typeof notebookContext.business_day === 'string') {
    safeNotebookContext.business_day = notebookContext.business_day.slice(0, 20);
  }

  if (notebookContext.daily_summary && typeof notebookContext.daily_summary === 'object') {
    safeNotebookContext.daily_summary = {
      score: Number.isFinite(notebookContext.daily_summary.score)
        ? notebookContext.daily_summary.score
        : null,
      reasons: Array.isArray(notebookContext.daily_summary.reasons)
        ? notebookContext.daily_summary.reasons.filter((v) => typeof v === 'string').slice(0, 8)
        : [],
      myReply: typeof notebookContext.daily_summary.myReply === 'string'
        ? notebookContext.daily_summary.myReply.slice(0, 300)
        : null,
    };
  }
}
    await _brain.ask(
      {
        restaurant_id: restaurantId,
        question: question.trim().slice(0, 500),
        restaurant_name: restaurant.name || 'Restaurant',
        segment: RESTAURANT_SEGMENT_LABEL(restaurant.segment),
        session_id: typeof sessionId === 'string' && sessionId ? sessionId : 'default',
        conversation_history: Array.isArray(conversationHistory) ? conversationHistory.slice(-12) : undefined,
        notebook_context:
          Object.keys(safeNotebookContext).length > 0 || selectedNote
            ? {
              ...safeNotebookContext,
              ...(selectedNote
                ? {
                  selected_note: {
                    id: selectedNote.id,
                    title: selectedNote.title,
                    body: selectedNote.body,
                    kind: selectedNote.kind,
                    topic: selectedNote.topic,
                    source: selectedNote.source,
                    deepLink: selectedNote.deepLink,
                    businessDay: selectedNote.businessDay,
                    facts: selectedNote.facts,
                  },
                }
              : {}),
          }
        : undefined,
      },
      req,
      res
    );
  } catch (err) {
    next(err);
  }
}

function RESTAURANT_SEGMENT_LABEL(segment) {
  if (!segment || typeof segment !== 'string') return 'restro';
  return segment;
}

export async function confirmAskAction(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { actionId, tool, params, sessionId } = req.body ?? {};
    if (!actionId || typeof actionId !== 'string') {
      return res.status(400).json({ error: 'actionId required' });
    }
    if (!tool || typeof tool !== 'string') {
      return res.status(400).json({ error: 'tool required' });
    }

    const data = await brain.confirmAction({
      restaurant_id: restaurantId,
      action_id: actionId,
      tool,
      // Never trust the client's tenant id in params — force the authenticated restaurant.
      params: { ...(params && typeof params === 'object' ? params : {}), restaurant_id: restaurantId },
      session_id: typeof sessionId === 'string' && sessionId ? sessionId : 'default',
    });

    if (!data) {
      return res.status(502).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getPrepToday(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.getPrepPrediction(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getInventoryAlerts(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.inventoryAlerts(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getChurnReport(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const refresh = req.query.refresh === 'true';
    const report = await brain.churnReport(restaurantId, refresh);
    if (!report) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(report);
  } catch (err) {
    next(err);
  }
}

export async function getOfferSuggestions(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.offerSuggestions(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function activateOfferSuggestion(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { label, type, value, item_ids, duration_minutes, trigger, whatsapp_teaser } = req.body ?? {};

    if (trigger !== 'expiring_stock' && trigger !== 'slow_items' && trigger !== 'dead_hours') {
      return res.status(400).json({ error: 'Invalid trigger' });
    }

    const safeLabel = String(label || '').trim().slice(0, 200);
    if (!safeLabel) {
      return res.status(400).json({ error: 'label required' });
    }

    const otype = type === 'fixed' ? 'fixed' : 'percentage';
    let val = Number(value);
    if (!Number.isFinite(val)) {
      return res.status(400).json({ error: 'value required' });
    }
    if (otype === 'percentage') {
      val = Math.max(0, Math.min(100, val));
    } else {
      val = Math.max(0, val);
    }

    const rawIds = Array.isArray(item_ids) ? item_ids : [];
    const itemIds = rawIds
      .map((id) => (mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : null))
      .filter(Boolean);
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) {
        return res.status(400).json({ error: 'One or more item_ids are invalid for this restaurant' });
      }
    }

    const duration = Math.min(24 * 60, Math.max(15, Number(duration_minutes) || 240));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + duration * 60 * 1000);
    const code = `RB_AI_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const newOffer = await Offer.create({
      restaurantId,
      label: safeLabel,
      type: otype,
      value: val,
      itemIds: itemIds.length ? itemIds : undefined,
      code,
      startAt: now,
      endAt: expiresAt,
      isActive: true,
      maxUses: 100,
      usageCount: 0,
      autoSource: trigger,
      autoGenerated: true,
      autoApproved: false,
    });

    const safeTeaser = typeof whatsapp_teaser === 'string' ? whatsapp_teaser.slice(0, 160) : '';
    res.json({ offer_id: newOffer._id.toString(), code: newOffer.code, ...(safeTeaser ? { whatsapp_teaser: safeTeaser } : {}) });
  } catch (err) {
    next(err);
  }
}

export async function getPulse(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const dateStr = req.query.date;

    const data = await brain.pulse(restaurantId, dateStr);

    if (!data) {
      return res.json({
        date: new Date().toISOString().slice(0, 10),
        highlights: [],
        predictions: [],
        alerts: [],
        actions: [],
        inventory_warnings: [],
        summary: null,
        order_count: 0,
        revenue: 0,
        prev_revenue: 0,
        prev_order_count: 0,
        revenue_delta_pct: null,
        avg_star_rating: null,
        dead_hours: [],
        complaint_count: 0,
        top_items: [],
        low_performers: [],
      });
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getKitchenBottlenecks(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.bottlenecks(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getStaffInsights(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.staffInsights(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getComplaintPatterns(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.complaintPatterns(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getRevenueForecast(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.forecast(restaurantId, parseInt(req.query.days) || 7);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getPricingSuggestions(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.pricingSuggestions(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getMenuDoctor(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const refresh = req.query.refresh === 'true';

    if (refresh) {
      const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
      const planTier = restaurant?.plan?.tier || 'starter';
      const brainBudget = await checkAndIncrementBrainBudget(restaurantId, planTier, 'llm');
      if (!brainBudget.allowed) {
        return res.status(429).json({
          error: 'Daily AI limit reached. Try again tomorrow or upgrade your plan.',
          code: 'BRAIN_BUDGET',
        });
      }
    }

    const data = await brain.menuDoctor(restaurantId, refresh);
    if (!data) {
      return res.status(503).json({ error: 'Brain service unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getKitchenSequence(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { order_ids } = req.body ?? {};
    const data = await brain.sequenceOrders({
      restaurant_id: restaurantId,
      order_ids: Array.isArray(order_ids) ? order_ids : [],
    });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getNudge(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { trigger, cart_items } = req.body ?? {};
    const data = await brain.nudge({
      restaurant_id: restaurantId,
      trigger: trigger || 'idle',
      cart_items: Array.isArray(cart_items) ? cart_items : undefined,
    });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getReorder(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { customer_phone_hash, customer_phone } = req.body ?? {};
    const phoneIdentifier = customer_phone_hash || customer_phone;
    if (!phoneIdentifier) {
      return res.status(400).json({ error: 'customer_phone_hash or customer_phone required' });
    }
    const data = await brain.reorder({
      restaurant_id: restaurantId,
      customer_phone_hash: phoneIdentifier,
    });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getReviewResponse(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { review_text, rating, customer_name } = req.body ?? {};
    if (!review_text) {
      return res.status(400).json({ error: 'review_text required' });
    }
    const data = await brain.reviewResponse({
      restaurant_id: restaurantId,
      review_text,
      rating: typeof rating === 'number' ? rating : undefined,
      customer_name: customer_name || undefined,
    });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getBrainStats(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.stats(restaurantId);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function scanInventory(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const data = await brain.scanInventory({ restaurant_id: restaurantId });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

const EXPECTED_STOCK_CACHE = new Map();
const EXPECTED_STOCK_TTL_MS = 10 * 60 * 1000;

export async function getExpectedStock(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const ingredientIds = typeof req.query.ingredientIds === 'string' ? req.query.ingredientIds : '';
    const ids = ingredientIds.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length > 200) {
      return res.status(400).json({ error: 'ingredientIds cap is 200' });
    }
    const cacheKey = `${restaurantId}:${ids.length ? ids.slice().sort().join(',') : 'all'}`;
    const hit = EXPECTED_STOCK_CACHE.get(cacheKey);
    if (hit && Date.now() - hit.ts < EXPECTED_STOCK_TTL_MS) {
      return res.json(hit.data);
    }
    const data = await brain.expectedStock(restaurantId, ids.length ? ids.join(',') : undefined);
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    EXPECTED_STOCK_CACHE.set(cacheKey, { ts: Date.now(), data });
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function inventoryAction(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const { action_type, item_id } = req.body ?? {};
    if (!action_type || !item_id) {
      return res.status(400).json({ error: 'action_type and item_id required' });
    }
    const data = await brain.inventoryAction({
      restaurant_id: restaurantId,
      action_type,
      item_id,
    });
    if (!data) {
      return res.status(503).json({ error: 'Brain temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function getAdvisor(req, res, next) {
  try {
    const restaurantId = assertOwnerOrManagerAccess(req);
    const refresh = req.query.refresh === 'true';
    const data = await _brain.advisor(restaurantId, refresh);
    if (!data) {
      return res.status(502).json({ error: 'Advisor temporarily unavailable' });
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
}

// Floor bubble — any authenticated staff of the restaurant; the role bucket (manager vs floor)
// decides which hat's signals they get.
export async function getFloorSignals(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user.restaurantId !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const role = ['owner', 'manager', 'supervisor'].includes(req.user.role) ? 'manager' : 'floor';
    const data = await _brain.floorSignals(restaurantId, role);
    res.json(data || { signals: [] });
  } catch (err) {
    next(err);
  }
}

/**
 * ROI receipt — "Sling made you ₹X this week." Counts upsells the operator accepted
 * straight from Sling's coach (source=sling_coach, type=accepted) over the last N days
 * and values them by the suggested item's current price. This is the proof loop: it's
 * what turns Sling from a demo into something an owner enforces.
 */
export async function getUpsellRoi(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user.restaurantId !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const rows = await UpsellEvent.aggregate([
      { $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          source: 'sling_coach', type: 'accepted', createdAt: { $gte: since },
      } },
      { $group: { _id: '$suggestedItemId', count: { $sum: 1 } } },
    ]);

    const ids = rows.map((r) => r._id).filter(Boolean);
    const priceById = new Map();
    if (ids.length) {
      const items = await MenuItem.find({ _id: { $in: ids } }).select('_id price').lean();
      items.forEach((m) => priceById.set(String(m._id), Number(m.price) || 0));
    }

    let accepted = 0;
    let revenue = 0;
    for (const r of rows) {
      accepted += r.count;
      revenue += (priceById.get(String(r._id)) || 0) * r.count;
    }

    res.json({ days, accepted, revenue: Math.round(revenue), since: since.toISOString() });
  } catch (err) {
    next(err);
  }
}

/**
 * Sling speaks — TTS a short Hinglish line to the operator's earphone. Used to voice the
 * coach suggestion / floor nudge that's shown on screen. Returns { audioBase64 } WAV.
 */
export async function speakLine(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user.restaurantId !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const text = String(req.body?.text || '').slice(0, 300).trim();
    if (!text) return res.status(400).json({ error: 'text required' });
    if (!getTts()) return res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
    const audioBase64 = await synthesizeCached(text);
    res.json({ audioBase64 });
  } catch (err) {
    next(err);
  }
}

/**
 * Context-aware cart upsell — the coach's brain. Given the current cart, returns the
 * top suggestions ranked by margin + slow-mover + converts + time-of-day + weather +
 * basket-pair fit. Returns { suggestions: [] } on brain failure so the client falls
 * back to its co-occurrence pairings.
 */
export async function getCartUpsell(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user.restaurantId !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const cartItemIds = Array.isArray(req.body?.cartItemIds)
      ? req.body.cartItemIds.map(String).slice(0, 25)
      : [];
    const candidateIds = Array.isArray(req.body?.candidateIds)
      ? req.body.candidateIds.map(String).slice(0, 40)
      : null;
    const hour = Number.isInteger(req.body?.hour) ? req.body.hour : null;
    const data = await _brain.cartUpsell(restaurantId, cartItemIds, candidateIds, hour);
    res.json(data || { suggestions: [] });
  } catch (err) {
    next(err);
  }
}
