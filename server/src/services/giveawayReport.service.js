import Order from '../models/Order.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Aggregate internal / given-away ("bogus") punches in a window.
 * Reads Order where internal.isInternal === true, status !== cancelled,
 * createdAt within [from, to]. Give-aways are never sales — this is
 * visibility only.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {Date} from
 * @param {Date} to
 */
export async function buildGiveawayBreakdown(restaurantId, from, to) {
  const internalOrders = await Order.find({
    restaurantId,
    createdAt: { $gte: from, $lte: to },
    status: { $ne: 'cancelled' },
    'internal.isInternal': true,
  }).select('internal items').lean();

  const reasonMap = new Map();
  const staffMap = new Map();
  const dishMap = new Map();
  let count = 0, cost = 0, menu = 0;

  for (const o of internalOrders) {
    const i = o.internal || {};
    const c = Number(i.costValue) || 0;
    const m = Number(i.menuValue) || 0;
    count += 1; cost += c; menu += m;

    const rk = i.reason || 'other';
    const r = reasonMap.get(rk) || { reason: rk, count: 0, cost: 0, menu: 0 };
    r.count += 1; r.cost += c; r.menu += m; reasonMap.set(rk, r);

    const sk = i.staffId ? String(i.staffId) : 'unknown';
    const s = staffMap.get(sk) || { staffId: sk, staffName: i.staffName || 'Unknown', count: 0, cost: 0, menu: 0 };
    s.count += 1; s.cost += c; s.menu += m; staffMap.set(sk, s);

    for (const it of o.items || []) {
      const q = Number(it.quantity) || 0;
      if (!q) continue;
      const dk = it.menuItemId ? String(it.menuItemId) : (it.name || 'Item');
      const d = dishMap.get(dk) || { name: it.name || 'Item', qty: 0, menu: 0 };
      d.qty += q; d.menu += (Number(it.price) || 0) * q; dishMap.set(dk, d);
    }
  }

  return {
    total: { count, cost: round2(cost), menu: round2(menu) },
    byReason: [...reasonMap.values()].map((r) => ({ ...r, cost: round2(r.cost), menu: round2(r.menu) })).sort((a, b) => b.menu - a.menu),
    byStaff: [...staffMap.values()].map((s) => ({ ...s, cost: round2(s.cost), menu: round2(s.menu) })).sort((a, b) => b.menu - a.menu),
    byDish: [...dishMap.values()].map((d) => ({ ...d, menu: round2(d.menu) })).sort((a, b) => b.menu - a.menu),
  };
}
