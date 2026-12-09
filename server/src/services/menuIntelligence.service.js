// server/src/services/menuIntelligence.service.js
// Pure behavioral (buying-pattern) engine for Menu Intelligence — no DB/IO.
import { detectCategoryType } from './foodGraph.service.js';

export const MIN_PAIR = 3;       // min co-occurrences to surface a pair
export const ATTACH_LOW = 0.35;  // below this = "usually bought alone"

/**
 * One pass over orders; each order contributes its DISTINCT item set (basket).
 * @param {Array} orders   [{ items: [{ menuItemId, price, quantity }] }]
 * @param {Map<string,object>} itemsById  id -> menu item meta ({ name, price, category, ... })
 */
export function computeBasketStats(orders, itemsById, { days = 30 } = {}) {
  const N = orders.length;
  const itemOrders = new Map(), soloOrders = new Map(), qty = new Map(), revenue = new Map(), pairCount = new Map();

  for (const order of orders) {
    const lines = order.items || [];
    for (const l of lines) {
      const id = l.menuItemId?.toString?.() ?? l.menuItemId;
      if (!id) continue;
      const q = Number(l.quantity) || 0;
      qty.set(id, (qty.get(id) || 0) + q);
      revenue.set(id, (revenue.get(id) || 0) + q * (Number(l.price) || 0));
    }
    const ids = [...new Set(lines.map((l) => (l.menuItemId?.toString?.() ?? l.menuItemId)).filter(Boolean))];
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      itemOrders.set(a, (itemOrders.get(a) || 0) + 1);
      if (ids.length === 1) soloOrders.set(a, (soloOrders.get(a) || 0) + 1);
      for (let j = i + 1; j < ids.length; j++) {
        const b = ids[j];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
      }
    }
  }

  const itemStats = new Map();
  for (const [id, io] of itemOrders.entries()) {
    const solo = soloOrders.get(id) || 0;
    const meta = itemsById.get(id) || {};
    itemStats.set(id, {
      id, name: meta.name || 'Item', price: Number(meta.price) || 0,
      categoryType: detectCategoryType(meta).categoryType || 'unknown',
      qty: qty.get(id) || 0, revenue: revenue.get(id) || 0,
      itemOrders: io, soloOrders: solo,
      attachRate: io > 0 ? (io - solo) / io : 0,
      velocity: (qty.get(id) || 0) / days,
    });
  }

  const pairs = [];
  for (const [key, count] of pairCount.entries()) {
    if (count < MIN_PAIR) continue;
    const [a, b] = key.split(':');
    const ioA = itemOrders.get(a) || 0, ioB = itemOrders.get(b) || 0;
    if (ioA < 2 || ioB < 2) continue;
    pairs.push({ a, b, coCount: count, confA: count / ioA, confB: count / ioB, lift: (count * N) / (ioA * ioB) });
  }
  pairs.sort((x, y) => (y.lift - x.lift) || (y.coCount - x.coCount));
  return { N, itemStats, pairs };
}

/** Stronger association → smaller discount. Clamp 8–18%. */
export function comboPrice(lift, priceA, priceB) {
  const sum = (Number(priceA) || 0) + (Number(priceB) || 0);
  if (sum <= 0) return { suggestedComboPrice: 0, discountPct: 0, savings: 0 };
  const L = Math.max(1, Math.min(4, Number(lift) || 1));
  const d = Math.max(0.08, Math.min(0.18, 0.18 - ((L - 1) / 3) * 0.10));
  const suggestedComboPrice = Math.round(sum * (1 - d));
  return { suggestedComboPrice, discountPct: Math.round(d * 100), savings: sum - suggestedComboPrice };
}

export function deriveBoughtTogether(stats, { alreadyComboPairs = new Set(), limit = 8 } = {}) {
  const out = [];
  for (const p of stats.pairs) {
    const a = stats.itemStats.get(p.a), b = stats.itemStats.get(p.b);
    if (!a || !b) continue;
    const cp = comboPrice(p.lift, a.price, b.price);
    out.push({
      a: { id: a.id, name: a.name, price: a.price },
      b: { id: b.id, name: b.name, price: b.price },
      coCount: p.coCount, confidence: Number(Math.max(p.confA, p.confB).toFixed(2)), lift: Number(p.lift.toFixed(2)),
      alreadyCombo: alreadyComboPairs.has([p.a, p.b].sort().join('-')),
      suggestedComboPrice: cp.suggestedComboPrice, savings: cp.savings, source: 'orders',
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function deriveMissedAttach(stats, { limit = 6 } = {}) {
  const items = [...stats.itemStats.values()];
  if (!items.length) return [];
  const oc = items.map((i) => i.itemOrders).sort((a, b) => a - b);
  const p75 = oc[Math.floor(oc.length * 0.75)] || 0;
  const bestPartner = new Map();
  for (const p of stats.pairs) {
    for (const [self, other] of [[p.a, p.b], [p.b, p.a]]) {
      const cur = bestPartner.get(self);
      if (!cur || p.lift > cur.lift) bestPartner.set(self, { id: other, lift: p.lift });
    }
  }
  return items
    .filter((i) => i.itemOrders >= Math.max(3, p75) && i.attachRate < ATTACH_LOW)
    .map((i) => ({ i, score: i.itemOrders * (ATTACH_LOW - i.attachRate) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map(({ i }) => {
      const bp = bestPartner.get(i.id);
      const partner = bp ? stats.itemStats.get(bp.id) : null;
      return {
        item: { id: i.id, name: i.name, price: i.price, itemOrders: i.itemOrders, attachRate: Number(i.attachRate.toFixed(2)) },
        partner: partner ? { id: partner.id, name: partner.name, price: partner.price } : null,
        source: partner ? 'orders' : 'none',
      };
    });
}

export function derivePerformance(stats) {
  const items = [...stats.itemStats.values()];
  if (!items.length) return { anchors: [], hiddenGems: [], deadWeight: [], steady: [] };
  const qtys = items.map((i) => i.qty).sort((a, b) => a - b);
  const q = (p) => qtys[Math.floor(qtys.length * p)] || 0;
  const medianQty = q(0.5), topQ = q(0.75), botVel = q(0.25);
  const highLift = new Set(stats.pairs.filter((p) => p.lift >= 1.5).flatMap((p) => [p.a, p.b]));
  const anchors = [], hiddenGems = [], deadWeight = [], steady = [];
  for (const i of items) {
    const row = { id: i.id, name: i.name, qty: i.qty, revenue: Math.round(i.revenue), attachRate: Number(i.attachRate.toFixed(2)), velocity: Number(i.velocity.toFixed(2)) };
    if (i.qty >= topQ && topQ > 0) anchors.push(row);
    else if (i.qty <= medianQty && i.attachRate >= 0.5 && highLift.has(i.id)) hiddenGems.push(row);
    else if (i.qty <= botVel && i.attachRate < 0.2) deadWeight.push(row);
    else steady.push(row);
  }
  return {
    anchors: anchors.sort((a, b) => b.qty - a.qty).slice(0, 8),
    hiddenGems: hiddenGems.sort((a, b) => b.attachRate - a.attachRate).slice(0, 6),
    deadWeight: deadWeight.sort((a, b) => a.velocity - b.velocity).slice(0, 6),
    steady,
  };
}

export function deriveCategoryMix(stats) {
  const byCat = new Map();
  for (const i of stats.itemStats.values()) {
    const c = byCat.get(i.categoryType) || { categoryType: i.categoryType, revenue: 0, itemCount: 0 };
    c.revenue += i.revenue; c.itemCount += 1;
    byCat.set(i.categoryType, c);
  }
  const total = [...byCat.values()].reduce((s, c) => s + c.revenue, 0) || 1;
  return [...byCat.values()]
    .map((c) => ({ categoryType: c.categoryType, revenue: Math.round(c.revenue), revenueShare: Number((c.revenue / total).toFixed(3)), itemCount: c.itemCount }))
    .sort((a, b) => b.revenue - a.revenue);
}
