import Order from '../models/Order.js';
import Review from '../models/Review.js';
import Restaurant from '../models/Restaurant.js';
import Ingredient from '../models/Ingredient.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { dishCostMap } from './dishCostMap.js';
import client, { AI_MODELS } from './claudeClient.js';
import { checkAndIncrementBudget } from './claudeBudget.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';

/**
 * Out-of-stock and near-low ingredient names for the weekly digest's cost
 * intelligence section. v2 outlets read `ingredients_v2` (field map:
 * currentStock -> stock, minimumStock -> par); legacy outlets are unchanged.
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @returns {Promise<{ lowStockItems: string[], nearLowStock: string[] }>}
 */
export async function lowStockLines(restaurantId) {
  if (await isInventoryV2(restaurantId)) {
    const ingredients = await IngredientV2.find({ restaurantId, isActive: true })
      .select('name stock par')
      .lean();
    const lowStockItems = ingredients.filter((i) => i.stock <= 0).map((i) => i.name);
    const nearLowStock = ingredients
      .filter((i) => i.par > 0 && i.stock > 0 && i.stock <= i.par)
      .map((i) => i.name);
    return { lowStockItems, nearLowStock };
  }

  const lowStockItems = await Ingredient.find({ restaurantId, isActive: true })
    .where('currentStock').lte(0).select('name unit').lean()
    .then((items) => items.map((i) => i.name));
  const nearLowStock = await Ingredient.find({ restaurantId, isActive: true, minimumStock: { $gt: 0 } })
    .lean().then((items) => items.filter((i) => i.currentStock <= i.minimumStock && i.currentStock > 0).map((i) => i.name));
  return { lowStockItems, nearLowStock };
}

function buildDishMapFromOrders(orders) {
  const map = {};
  orders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const name = item.name || 'Unknown';
      const id = item.menuItemId?.toString() || name;
      if (!map[id]) map[id] = { name, quantity: 0, revenue: 0 };
      map[id].quantity += Number(item.quantity) || 0;
      map[id].revenue += (Number(item.price) || 0) * (Number(item.quantity) || 0);
    });
  });
  return map;
}

export async function generateDigestForRestaurant(restaurantId) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select('name settings.timezone plan.tier')
    .lean();
  if (!restaurant) return null;

  const now = new Date();
  const to = new Date(now);
  const from = new Date(now);
  from.setDate(from.getDate() - 7);

  const orders = await Order.find({
    restaurantId,
    status: { $in: ['served', 'delivered'] },
    'internal.isInternal': { $ne: true },
    createdAt: { $gte: from, $lte: to },
  })
    .select('total items createdAt')
    .lean();

  const totalRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const orderCount = orders.length;
  const dishMap = buildDishMapFromOrders(orders);
  const topDishes = Object.entries(dishMap)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 5)
    .map(([id, d]) => ({ name: d.name, quantity: d.quantity, revenue: d.revenue }));
  const lowPerformers = Object.entries(dishMap)
    .filter(([, d]) => d.quantity < 3)
    .map(([, d]) => d.name);

  const reviews = await Review.find({
    restaurantId,
    status: 'approved',
    createdAt: { $gte: from, $lte: to },
  })
    .select('dishRatings deliveryRating createdAt')
    .lean();

  const reviewHighlights = reviews
    .flatMap((r) => (r.dishRatings || []).filter((d) => d.comment))
    .slice(0, 5)
    .map((d) => `${d.menuItemName}: ${(d.comment || '').slice(0, 80)}`);

  let costSummary = '';
  try {
    const costMap = await dishCostMap(restaurantId);

    const dishCosts = topDishes.map((d) => {
      const menuItemId = Object.entries(dishMap).find(([, v]) => v.name === d.name)?.[0];
      const cost = menuItemId ? (costMap[menuItemId] || 0) : 0;
      const margin = d.revenue > 0 && cost > 0 ? Math.round(((d.revenue - cost * d.quantity) / d.revenue) * 100) : null;
      return { name: d.name, cost, margin };
    }).filter((d) => d.cost > 0);

    const { lowStockItems, nearLowStock } = await lowStockLines(restaurantId);

    if (dishCosts.length > 0 || lowStockItems.length > 0 || nearLowStock.length > 0) {
      costSummary = '\n- Cost intelligence:';
      if (dishCosts.length > 0) {
        costSummary += `\n  Top dish margins: ${dishCosts.map((d) => `${d.name} (cost ₹${d.cost.toFixed(0)}, margin ${d.margin != null ? d.margin + '%' : 'N/A'})`).join(', ')}`;
      }
      if (lowStockItems.length > 0) {
        costSummary += `\n  Out of stock ingredients: ${lowStockItems.join(', ')}`;
      }
      if (nearLowStock.length > 0) {
        costSummary += `\n  Low stock warning: ${nearLowStock.join(', ')}`;
      }
    }
  } catch (err) {
    console.error('[digest] Cost intelligence error:', err.message);
  }

  const summaryText = `
Restaurant: ${restaurant.name}
Last 7 days:
- Orders: ${orderCount}
- Revenue: ₹${totalRevenue.toFixed(0)}
- Top dishes by revenue: ${topDishes.map((d) => `${d.name} (${d.quantity} sold)`).join(', ') || 'none'}
- Low performers (under 3 orders): ${lowPerformers.join(', ') || 'none'}
- Review highlights: ${reviewHighlights.join(' | ') || 'none'}${costSummary}
`.trim();

  const DIGEST_MIN_ORDERS = Number(process.env.DIGEST_MIN_ORDERS) || 5;
  const fallbackText = `Week in review: ${orderCount} orders, ₹${totalRevenue.toFixed(0)} revenue. Top: ${topDishes.map((d) => d.name).join(', ') || 'n/a'}. Consider promoting low-performing items.`;
  if (orderCount < DIGEST_MIN_ORDERS) {
    return { rawText: fallbackText, briefing: null };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    return { rawText: fallbackText, briefing: null };
  }
  const budget = await checkAndIncrementBudget(restaurantId, restaurant.plan?.tier || 'growth');
  if (!budget.allowed) {
    return { rawText: fallbackText, briefing: null };
  }

  const prompt = `You are an analyst for a restaurant. Based on this weekly data, provide a structured Monday Briefing. Use exactly these section headers (one per line) and your content below each. If cost/ingredient data is available, incorporate cost intelligence into your analysis (e.g. margin opportunities, stock warnings, cost optimization suggestions).

OBSERVATION
(One specific observation, e.g. "Paneer Tikka sales dropped 15% last week despite higher footfall on Friday.")

AI ANALYSIS
(Brief explanation incorporating cost data if available, e.g. "Paneer Tikka has a 72% margin but low visibility. Meanwhile, Butter Chicken (45% margin) is your top seller.")

RECOMMENDED ACTION
(One clear action, e.g. "Move Paneer Tikka to the Chef's Special category for the next 3 days.")

EXPECTED LIFT
(Expected impact if possible, e.g. "+₹5,000 Revenue" or "Improved margin by 5% on top items.")

${summaryText}`;

  try {
    const message = await client.messages.create({
      max_tokens: 400,
      model: AI_MODELS.smart,
      messages: [{ role: 'user', content: prompt }],
    });
    const text = message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
    if (!text) return { rawText: fallbackText, briefing: null }

    const sectionNames = ['OBSERVATION', 'AI ANALYSIS', 'RECOMMENDED ACTION', 'EXPECTED LIFT'];
    const sections = {};
    let currentKey = null;
    const lines = text.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      const upper = trimmed.toUpperCase();
      const matched = sectionNames.find((s) => upper === s || upper.startsWith(s + ':'));
      if (matched) {
        currentKey = matched;
        const afterHeader = trimmed.replace(new RegExp(`^${matched}:?\\s*`, 'i'), '').trim();
        sections[currentKey] = afterHeader ? [afterHeader] : [];
      } else if (currentKey && sections[currentKey]) {
        sections[currentKey].push(trimmed);
      }
    }
    const briefing = Object.keys(sections).length
      ? {
          observation: (sections['OBSERVATION'] || []).join('\n').trim(),
          analysis: (sections['AI ANALYSIS'] || []).join('\n').trim(),
          action: (sections['RECOMMENDED ACTION'] || []).join('\n').trim(),
          expectedLift: (sections['EXPECTED LIFT'] || []).join('\n').trim(),
        }
      : null;
    return { rawText: text, briefing };
  } catch (err) {
    console.error('[digest] Claude error:', err.message);
    return { rawText: fallbackText, briefing: null };
  }
}

function isSameCalendarDay(date, timezone = 'Asia/Kolkata') {
  const d = new Date(date);
  const now = new Date();
  const dayStr = (dt) => dt.toLocaleDateString('en-CA', { timeZone: timezone });
  return dayStr(d) === dayStr(now);
}

export async function generateAndSaveDigest(restaurantId) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select('digestLastAt digestLastText digestLastBriefing settings.timezone')
    .lean();
  if (!restaurant) return;
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  if (restaurant.digestLastAt && isSameCalendarDay(restaurant.digestLastAt, tz)) {
    return;
  }

  const result = await generateDigestForRestaurant(restaurantId);
  if (!result) return;
  const update = {
    digestLastText: result.rawText || result,
    digestLastAt: new Date(),
  };
  if (result.briefing) {
    update.digestLastBriefing = result.briefing;
  }
  await Restaurant.updateOne({ _id: restaurantId }, { $set: update });
}
