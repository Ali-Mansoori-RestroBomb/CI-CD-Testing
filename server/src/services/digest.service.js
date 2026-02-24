import Order from '../models/Order.js';
import Review from '../models/Review.js';
import Restaurant from '../models/Restaurant.js';
import client, { AI_MODELS } from './claudeClient.js';
import { checkAndIncrementBudget } from './claudeBudget.js';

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

  const summaryText = `
Restaurant: ${restaurant.name}
Last 7 days:
- Orders: ${orderCount}
- Revenue: ₹${totalRevenue.toFixed(0)}
- Top dishes by revenue: ${topDishes.map((d) => `${d.name} (${d.quantity} sold)`).join(', ') || 'none'}
- Low performers (under 3 orders): ${lowPerformers.join(', ') || 'none'}
- Review highlights: ${reviewHighlights.join(' | ') || 'none'}
`.trim();

  const DIGEST_MIN_ORDERS = Number(process.env.DIGEST_MIN_ORDERS) || 5;
  const fallbackText = `Week in review: ${orderCount} orders, ₹${totalRevenue.toFixed(0)} revenue. Top: ${topDishes.map((d) => d.name).join(', ') || 'n/a'}. Consider promoting low-performing items.`;
  if (orderCount < DIGEST_MIN_ORDERS) {
    return { rawText: fallbackText, briefing: null };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  const budget = await checkAndIncrementBudget(restaurantId, restaurant.plan?.tier || 'growth');
  if (!apiKey || !budget.allowed) {
    return { rawText: fallbackText, briefing: null };
  }

  const prompt = `You are an analyst for a restaurant. Based on this weekly data, provide a structured Monday Briefing. Use exactly these section headers (one per line) and your content below each.

OBSERVATION
(One specific observation, e.g. "Paneer Tikka sales dropped 15% last week despite higher footfall on Friday.")

AI ANALYSIS
(Brief explanation, e.g. "It's currently buried on page 3 of your digital menu. Customers aren't seeing it.")

RECOMMENDED ACTION
(One clear action, e.g. "Move Paneer Tikka to the Chef's Special category for the next 3 days.")

EXPECTED LIFT
(Expected impact if possible, e.g. "+₹5,000 Revenue" or "Higher visibility and trial.")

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
