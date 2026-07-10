import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';
import MenuIntelligenceReport from '../models/MenuIntelligenceReport.js';
import defaultClient, { AI_MODELS } from './claudeClient.js';
import { getFoodGraphPairings } from './foodGraph.service.js';
import {
  computeBasketStats, comboPrice, deriveBoughtTogether, deriveMissedAttach, derivePerformance, deriveCategoryMix,
} from './menuIntelligence.service.js';

const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function modeFor(n) { return n < 50 ? 'day1' : n < 500 ? 'learning' : 'full'; }

/** Fill boughtTogether with food-graph blends when real pairs are thin (labelled). */
function blendFoodGraph(boughtTogether, items, segment, alreadyComboPairs, limit = 6) {
  if (boughtTogether.length >= limit) return boughtTogether;
  const seen = new Set(boughtTogether.map((r) => [r.a.id, r.b.id].sort().join('-')));
  for (const item of items) {
    const fg = getFoodGraphPairings(item, items, segment, 1);
    for (const partner of fg) {
      const key = [item._id.toString(), partner.menuItemId.toString()].sort().join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      const cp = comboPrice(1, item.price, partner.price);
      boughtTogether.push({
        a: { id: item._id.toString(), name: item.name, price: item.price || 0 },
        b: { id: partner.menuItemId.toString(), name: partner.name, price: partner.price || 0 },
        coCount: 0, confidence: 0, lift: 0, alreadyCombo: alreadyComboPairs.has(key),
        suggestedComboPrice: cp.suggestedComboPrice, savings: cp.savings, source: 'foodgraph',
      });
      if (boughtTogether.length >= limit) return boughtTogether;
    }
  }
  return boughtTogether;
}

function templatedAi(payload) {
  const actions = [];
  for (const bt of payload.boughtTogether.filter((r) => r.source === 'orders' && !r.alreadyCombo).slice(0, 3)) {
    actions.push({ type: 'create_combo', title: `Bundle ${bt.a.name} + ${bt.b.name}`,
      rationale: `Bought together ${bt.coCount}×${bt.lift ? ` (${bt.lift}× more than chance)` : ''}. Suggested ₹${bt.suggestedComboPrice}.`,
      itemIds: [bt.a.id, bt.b.id], partnerItemId: null, suggestedPrice: bt.suggestedComboPrice, impact: 'high' });
  }
  for (const m of payload.missedAttach.filter((x) => x.partner).slice(0, 2)) {
    actions.push({ type: 'set_pairing', title: `Upsell ${m.partner.name} with ${m.item.name}`,
      rationale: `${m.item.name} is usually bought alone (${Math.round(m.item.attachRate * 100)}% attach).`,
      itemIds: [m.item.id], partnerItemId: m.partner.id, suggestedPrice: 0, impact: 'medium' });
  }
  return { headline: 'Turn buying patterns into bundles', narrative:
    `Based on ${payload.orderCount} orders, your strongest opportunities are combos from items already bought together and upsells for high-traffic items ordered alone.`,
    actions: actions.slice(0, 6) };
}

async function callAi(payload, restaurant, llmClient) {
  const prompt = `You are a restaurant menu strategist. Given REAL buying-behavior signals, return STRICT JSON only.
Orders (30d): ${payload.orderCount} · Segment: ${restaurant.segment || 'general'}
Top bought-together (name a + name b · lift · coCount): ${payload.boughtTogether.slice(0, 6).map((r) => `${r.a.name}+${r.b.name} (${r.lift}x, ${r.coCount})`).join('; ') || 'none yet'}
Usually-bought-alone (high traffic, low attach): ${payload.missedAttach.map((m) => `${m.item.name} (${Math.round(m.item.attachRate * 100)}% attach)`).join('; ') || 'none'}
Dead weight: ${payload.performance.deadWeight.map((d) => d.name).join(', ') || 'none'}
Category revenue share: ${payload.categoryMix.map((c) => `${c.categoryType} ${Math.round(c.revenueShare * 100)}%`).join(', ')}
Return JSON: {"headline":"≤8 words","narrative":"2-3 sentences grounded in the numbers","actions":[{"type":"create_combo|set_pairing|promote_item|fix_deadweight|recategorize","title":"","rationale":"","itemIds":["menuItemId"...],"partnerItemId":"menuItemId or null","suggestedPrice":number,"impact":"high|medium|low"}]}
Use ONLY these menuItemIds: ${[...new Set(
  payload.boughtTogether.flatMap((r) => [r.a.id, r.b.id])
    .concat(payload.missedAttach.flatMap((m) => [m.item.id, m.partner?.id].filter(Boolean)))
    .concat([...payload.performance.anchors, ...payload.performance.hiddenGems, ...payload.performance.deadWeight].map((x) => x.id)),
)].join(', ')}
Max 6 actions. JSON only, no prose.`;
  const msg = await llmClient.messages.create({ model: AI_MODELS.smart, max_tokens: 900, messages: [{ role: 'user', content: prompt }] });
  const text = msg?.content?.[0]?.type === 'text' ? msg.content[0].text : '';
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no json');
  return JSON.parse(m[0]);
}

export async function buildBehavioralReport(restaurantId, restaurant, { llmClient = defaultClient, now = Date.now() } = {}) {
  const cutoff = new Date(now - THIRTY_DAYS_MS);
  const [orders, allItems] = await Promise.all([
    Order.find({ restaurantId, status: { $in: ['served', 'delivered'] }, 'internal.isInternal': { $ne: true }, createdAt: { $gte: cutoff } }).select('items').lean(),
    // Load ALL current menu items (available + unavailable) so sold items resolve their real
    // name/price instead of falling back to the "Item" placeholder. Deleted items simply won't
    // be here, and rows referencing them are dropped below.
    MenuItem.find({ restaurantId }).select('_id name price category courseOrder imageUrl isAvailable').lean(),
  ]);
  const itemsById = new Map(allItems.map((i) => [i._id.toString(), i]));
  const knownIds = new Set(itemsById.keys());
  const availableItems = allItems.filter((i) => i.isAvailable !== false);
  const stats = computeBasketStats(orders, itemsById);

  const alreadyComboPairs = new Set(); // combos are separate menu items; left empty for v1 (no false "alreadyCombo")
  const known2 = (r) => knownIds.has(r.a.id) && knownIds.has(r.b.id);
  let boughtTogether = deriveBoughtTogether(stats, { alreadyComboPairs, limit: 12 }).filter(known2).slice(0, 8);
  const mode = modeFor(orders.length);
  if (mode !== 'full') boughtTogether = blendFoodGraph(boughtTogether, availableItems, restaurant.segment, alreadyComboPairs, 6);

  const perf = derivePerformance(stats);
  const filterKnown = (arr) => arr.filter((x) => knownIds.has(x.id));
  const payload = {
    mode, orderCount: orders.length, generatedAt: new Date(now).toISOString(), dataThrough: new Date(now).toISOString(),
    boughtTogether,
    missedAttach: deriveMissedAttach(stats, { limit: 12 }).filter((m) => knownIds.has(m.item.id) && (!m.partner || knownIds.has(m.partner.id))).slice(0, 6),
    performance: { anchors: filterKnown(perf.anchors), hiddenGems: filterKnown(perf.hiddenGems), deadWeight: filterKnown(perf.deadWeight) },
    categoryMix: deriveCategoryMix(stats),
    setup: { categoryGaps: [], priceGaps: [] },
    ai: null,
  };

  // AI may only act on currently-available items.
  const validIds = new Set(availableItems.map((i) => i._id.toString()));
  try {
    const ai = await callAi(payload, restaurant, llmClient);
    const actions = (Array.isArray(ai.actions) ? ai.actions : [])
      .filter((x) => Array.isArray(x.itemIds) && x.itemIds.every((id) => validIds.has(String(id))) && (!x.partnerItemId || validIds.has(String(x.partnerItemId))))
      .slice(0, 6);
    payload.ai = { headline: String(ai.headline || '').slice(0, 120), narrative: String(ai.narrative || '').slice(0, 800), actions };
  } catch {
    payload.ai = templatedAi(payload);
  }
  return payload;
}

export async function getOrComputeReport(restaurantId, restaurant, { refresh = false, llmClient = defaultClient, now = Date.now() } = {}) {
  if (!refresh) {
    const stored = await MenuIntelligenceReport.findOne({ restaurantId }).lean();
    if (stored && stored.generatedAt && (now - new Date(stored.generatedAt).getTime()) < REPORT_TTL_MS) {
      return { payload: stored.payload, fresh: false };
    }
  }
  const payload = await buildBehavioralReport(restaurantId, restaurant, { llmClient, now });
  await MenuIntelligenceReport.updateOne(
    { restaurantId },
    { $set: { restaurantId, generatedAt: new Date(now), dataThrough: new Date(now), mode: payload.mode, orderCount: payload.orderCount, model: AI_MODELS.smart, payload } },
    { upsert: true },
  );
  return { payload, fresh: true };
}

export { default as MenuIntelligenceReport } from '../models/MenuIntelligenceReport.js';
