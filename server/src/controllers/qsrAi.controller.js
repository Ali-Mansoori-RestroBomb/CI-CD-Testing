import mongoose from 'mongoose';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import TreeAnalyticsEvent from '../models/TreeAnalyticsEvent.js';
import client, { AI_MODELS } from '../services/claudeClient.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId || req.user.restaurantId;
  if (!restaurantId || (req.user.restaurantId && req.user.restaurantId.toString() !== restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

async function getOrderAnalyticsData(restaurantId, days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  // Bucket hour-of-day and day-of-week in the outlet's timezone, not UTC.
  const rDoc = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  const timezone = rDoc?.settings?.timezone || 'Asia/Kolkata';
  const [itemStats, hourly, dayOfWeek] = await Promise.all([
    Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: since }, status: { $in: ['served', 'delivered'] } } },
      { $unwind: '$items' },
      { $group: { _id: { id: '$items.menuItemId', name: '$items.name' }, qty: { $sum: '$items.quantity' }, revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } } } },
      { $sort: { qty: -1 } },
      { $limit: 20 },
    ]),
    Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: since }, status: { $in: ['served', 'delivered'] } } },
      { $group: { _id: { $hour: { date: '$createdAt', timezone } }, count: { $sum: 1 }, revenue: { $sum: '$total' } } },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: since }, status: { $in: ['served', 'delivered'] } } },
      { $group: { _id: { $dayOfWeek: { date: '$createdAt', timezone } }, count: { $sum: 1 }, revenue: { $sum: '$total' } } },
      { $sort: { count: -1 } },
    ]),
  ]);
  return { itemStats, hourly, dayOfWeek };
}

export async function getMenuInsights(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const data = await getOrderAnalyticsData(restaurantId, 30);

    if (!data.itemStats.length) {
      return res.json({ insights: [{ title: 'Not enough data', body: 'Need at least a week of orders for insights.' }] });
    }

    const budgetOk = await checkAndIncrementBudget(restaurantId);
    if (!budgetOk) {
      const insights = data.itemStats.slice(0, 3).map((s) => ({
        title: `${s._id.name}`,
        body: `Sold ${s.qty} units, generating ₹${s.revenue} in the last 30 days.`,
      }));
      return res.json({ insights });
    }

    try {
      const prompt = `Analyze this QSR menu data and give 3-5 actionable insight cards. Each should have a title and body.
Top items: ${JSON.stringify(data.itemStats.slice(0, 10).map((s) => ({ name: s._id.name, qty: s.qty, revenue: s.revenue })))}
Hourly pattern: ${JSON.stringify(data.hourly)}
Day of week: ${JSON.stringify(data.dayOfWeek)}
Return JSON array: [{ "title": "...", "body": "..." }]`;

      const response = await client.messages.create({
        model: AI_MODELS.fast,
        max_tokens: 600,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = response.content[0]?.text || '[]';
      const match = text.match(/\[[\s\S]*\]/);
      const insights = match ? JSON.parse(match[0]) : [];
      res.json({ insights });
    } catch {
      const insights = data.itemStats.slice(0, 3).map((s) => ({
        title: `${s._id.name}`,
        body: `Sold ${s.qty} units, generating ₹${s.revenue} revenue.`,
      }));
      res.json({ insights });
    }
  } catch (err) {
    next(err);
  }
}

export async function getComboSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const cooccurrence = await Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: since }, status: { $in: ['served', 'delivered'] } } },
      { $unwind: '$items' },
      { $group: { _id: '$_id', itemNames: { $push: '$items.name' }, itemIds: { $push: '$items.menuItemId' } } },
      { $match: { 'itemNames.1': { $exists: true } } },
      { $limit: 200 },
    ]);

    if (cooccurrence.length < 5) {
      return res.json({ suggestions: [] });
    }

    const budgetOk = await checkAndIncrementBudget(restaurantId);
    if (!budgetOk) return res.json({ suggestions: [] });

    try {
      const pairs = cooccurrence.slice(0, 50).map((o) => o.itemNames.join(' + '));
      const prompt = `Based on these frequently ordered-together items, suggest 2-3 combo meal ideas with pricing.
Orders: ${pairs.join('; ')}
Return JSON: [{ "name": "...", "items": ["..."], "suggestedPrice": N, "rationale": "..." }]`;

      const response = await client.messages.create({
        model: AI_MODELS.fast,
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = response.content[0]?.text || '[]';
      const match = text.match(/\[[\s\S]*\]/);
      res.json({ suggestions: match ? JSON.parse(match[0]) : [] });
    } catch {
      res.json({ suggestions: [] });
    }
  } catch (err) {
    next(err);
  }
}

export async function getPeakHourAlerts(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const data = await getOrderAnalyticsData(restaurantId, 14);

    if (data.hourly.length === 0) {
      return res.json({ peakHour: null, prepSuggestions: [] });
    }

    const peak = data.hourly.reduce((a, b) => (b.count > a.count ? b : a), data.hourly[0]);
    const topItems = data.itemStats.slice(0, 5).map((s) => s._id.name);

    const budgetOk = await checkAndIncrementBudget(restaurantId);
    if (!budgetOk) {
      return res.json({
        peakHour: peak._id,
        expectedOrders: peak.count,
        prepSuggestions: topItems.map((n) => `Pre-prep ${n}`),
      });
    }

    try {
      const prompt = `Peak hour is ${peak._id}:00 with ~${peak.count} orders over 14 days. Top items: ${topItems.join(', ')}.
Give 3-4 prep suggestions. Return JSON: { "peakHour": N, "expectedOrders": N, "prepSuggestions": ["..."] }`;

      const response = await client.messages.create({
        model: AI_MODELS.fast,
        max_tokens: 300,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = response.content[0]?.text || '{}';
      const match = text.match(/\{[\s\S]*\}/);
      res.json(match ? JSON.parse(match[0]) : { peakHour: peak._id, expectedOrders: peak.count, prepSuggestions: [] });
    } catch {
      res.json({
        peakHour: peak._id,
        expectedOrders: peak.count,
        prepSuggestions: topItems.map((n) => `Pre-prep ${n}`),
      });
    }
  } catch (err) {
    next(err);
  }
}

export async function getDynamicPricingHints(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const data = await getOrderAnalyticsData(restaurantId, 30);

    if (data.hourly.length === 0) return res.json({ hints: [] });

    const budgetOk = await checkAndIncrementBudget(restaurantId);
    if (!budgetOk) return res.json({ hints: [] });

    try {
      const slowHours = data.hourly.filter((h) => h.count < (data.hourly.reduce((s, h2) => s + h2.count, 0) / data.hourly.length) * 0.5);
      const prompt = `Slow hours: ${JSON.stringify(slowHours)}. Top items: ${JSON.stringify(data.itemStats.slice(0, 5).map((s) => ({ name: s._id.name, qty: s.qty, revenue: s.revenue })))}.
Suggest 2-3 dynamic pricing or happy hour ideas. Return JSON: [{ "hint": "...", "rationale": "...", "suggestedAction": "..." }]`;

      const response = await client.messages.create({
        model: AI_MODELS.fast,
        max_tokens: 400,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = response.content[0]?.text || '[]';
      const match = text.match(/\[[\s\S]*\]/);
      res.json({ hints: match ? JSON.parse(match[0]) : [] });
    } catch {
      res.json({ hints: [] });
    }
  } catch (err) {
    next(err);
  }
}

export async function submitTreeAnalytics(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { events } = req.body;
    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({ error: 'events array required' });
    }
    const docs = events.slice(0, 50).map((e) => {
      const label =
        e.selectedLabel != null && e.selectedLabel !== ''
          ? String(e.selectedLabel)
          : e.optionLabel != null && e.optionLabel !== ''
            ? String(e.optionLabel)
            : undefined;
      return {
        restaurantId,
        nodeId: String(e.nodeId),
        optionLabel: label,
        timestamp: e.timestamp ? new Date(e.timestamp) : new Date(),
      };
    });
    await TreeAnalyticsEvent.insertMany(docs);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getTreeAnalytics(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const nodeStats = await TreeAnalyticsEvent.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), timestamp: { $gte: since } } },
      { $group: { _id: { nodeId: '$nodeId', optionLabel: '$optionLabel' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);

    const restaurant = await Restaurant.findById(restaurantId).select('settings.orderingFlow').lean();
    const tree = restaurant?.settings?.orderingFlow?.decisionTree || [];

    const budgetOk = await checkAndIncrementBudget(restaurantId);
    if (!budgetOk || nodeStats.length < 10) {
      return res.json({ nodeStats, suggestions: [] });
    }

    try {
      const prompt = `Decision tree analytics: ${JSON.stringify(nodeStats.slice(0, 20))}
Tree structure: ${JSON.stringify(tree.map((n) => ({ id: n.id, question: n.question, options: n.options.map((o) => o.label) })))}
Identify dropout points and suggest simplifications. Return JSON: [{ "suggestion": "...", "nodeId": "...", "impact": "..." }]`;

      const response = await client.messages.create({
        model: AI_MODELS.fast,
        max_tokens: 400,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = response.content[0]?.text || '[]';
      const match = text.match(/\[[\s\S]*\]/);
      res.json({ nodeStats, suggestions: match ? JSON.parse(match[0]) : [] });
    } catch {
      res.json({ nodeStats, suggestions: [] });
    }
  } catch (err) {
    next(err);
  }
}

export async function getReorderIntelligence(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const repeatCustomers = await Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: thirtyDaysAgo }, customerPhone: { $ne: null } } },
      { $group: { _id: '$customerPhone', orderCount: { $sum: 1 }, totalSpent: { $sum: '$total' }, lastOrder: { $max: '$createdAt' } } },
      { $match: { orderCount: { $gte: 2 } } },
      { $sort: { orderCount: -1 } },
      { $limit: 20 },
    ]);

    const topReorderItems = await Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), createdAt: { $gte: thirtyDaysAgo }, customerPhone: { $ne: null } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.name', count: { $sum: '$items.quantity' }, uniqueCustomers: { $addToSet: '$customerPhone' } } },
      { $project: { name: '$_id', count: 1, customerCount: { $size: '$uniqueCustomers' } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]);

    res.json({
      repeatCustomerCount: repeatCustomers.length,
      totalRepeatOrders: repeatCustomers.reduce((s, c) => s + c.orderCount, 0),
      topReorderItems: topReorderItems.map((i) => ({ name: i.name, count: i.count, customerCount: i.customerCount })),
      customers: repeatCustomers.map((c) => ({
        phone: c._id?.slice(-4) ? `****${c._id.slice(-4)}` : 'unknown',
        orderCount: c.orderCount,
        totalSpent: c.totalSpent,
      })),
    });
  } catch (err) {
    next(err);
  }
}
