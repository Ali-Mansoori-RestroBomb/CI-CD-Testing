import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import UpsellEvent from '../models/UpsellEvent.js';
import Recipe from '../models/Recipe.js';
import Ingredient from '../models/Ingredient.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import Restaurant from '../models/Restaurant.js';
import { isSingleDay, comparisonYmdRange, businessDayKey, localHour } from '../utils/analyticsPeriod.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

/**
 * Resolve the analytics window in the OUTLET'S business day: its timezone + businessDayStart, so
 * "per day" follows the outlet's set hours (e.g. late-night orders count to the same evening).
 * Returns { tz, offset, start, end } — start/end are UTC instants ([start, end)) or null.
 */
async function tzWindow(restaurantId, from, to) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
  const tz = r?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(r);
  let start = null, end = null;
  if (from && to) {
    start = dateRangeInTZ(String(from).slice(0, 10), tz, undefined, offset).start;
    end = dateRangeInTZ(String(to).slice(0, 10), tz, undefined, offset).end;
  }
  return { tz, offset, start, end };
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

function getTimeSlot(hour) {
  if (hour >= 6 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 21) return 'dinner';
  return 'late_night';
}

export async function getOverview(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    // Business-day window: the outlet's timezone + businessDayStart (so "per day" follows set hours).
    const { tz, offset, start, end } = await tzWindow(restaurantId, from, to);
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    if (start && end) filter.createdAt = { $gte: start, $lt: end };
    const orders = await Order.find(filter)
      .select('total createdAt tableId tableNumber')
      .lean();
    const totalRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const orderCount = orders.length;
    const byDay = {};
    const countByDay = {};
    const bySlot = { breakfast: 0, lunch: 0, dinner: 0, late_night: 0 };
    const byTable = {};
    orders.forEach((o) => {
      const day = businessDayKey(o.createdAt, tz, offset); // group by the outlet's business day
      byDay[day] = (byDay[day] || 0) + (Number(o.total) || 0);
      countByDay[day] = (countByDay[day] || 0) + 1;
      bySlot[getTimeSlot(localHour(o.createdAt, tz))] += Number(o.total) || 0;
      if (o.tableId) {
        const tid = o.tableId.toString();
        if (!byTable[tid]) byTable[tid] = { tableId: o.tableId, tableNumber: o.tableNumber ?? 0, revenue: 0 };
        byTable[tid].revenue += Number(o.total) || 0;
      }
    });
    const daily = Object.entries(byDay)
      .map(([date, revenue]) => ({ date, revenue }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const orderVolumeByDay = Object.entries(countByDay)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const revenueByTimeSlot = Object.entries(bySlot).map(([slot, revenue]) => ({ slot, revenue }));
    const revenueByTable = Object.values(byTable).sort((a, b) => a.tableNumber - b.tableNumber);
    const aov = orderCount > 0 ? totalRevenue / orderCount : 0;

    // Period-over-period comparison over the prior business-day window.
    let comparison = { totalRevenue: 0, orderCount: 0, aov: 0 };
    if (from && to) {
      const cmp = comparisonYmdRange(String(from).slice(0, 10), String(to).slice(0, 10));
      const cmpStart = dateRangeInTZ(cmp.from, tz, undefined, offset).start;
      const cmpEnd = dateRangeInTZ(cmp.to, tz, undefined, offset).end;
      const cmpOrders = await Order.find({
        restaurantId,
        status: { $in: ['served', 'delivered'] },
        'internal.isInternal': { $ne: true },
        createdAt: { $gte: cmpStart, $lt: cmpEnd },
      }).select('total').lean();
      const cmpRev = cmpOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
      const cmpCount = cmpOrders.length;
      comparison = { totalRevenue: cmpRev, orderCount: cmpCount, aov: cmpCount ? cmpRev / cmpCount : 0 };
    }

    // Single business-day → hour-by-hour (wall-clock hour in the outlet's timezone).
    let hourly;
    if (from && to && isSingleDay(from, to)) {
      const byHour = {};
      for (const o of orders) {
        const h = localHour(o.createdAt, tz);
        if (!byHour[h]) byHour[h] = { hour: h, revenue: 0, orders: 0 };
        byHour[h].revenue += Number(o.total) || 0;
        byHour[h].orders += 1;
      }
      hourly = Object.values(byHour).sort((a, b) => a.hour - b.hour);
    }

    res.json({
      totalRevenue,
      orderCount,
      daily,
      aov,
      orderVolumeByDay,
      revenueByTimeSlot,
      revenueByTable,
      comparison,
      ...(hourly ? { hourly } : {}),
    });
  } catch (err) {
    next(err);
  }
}

export async function getRevenue(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    const { tz, offset, start, end } = await tzWindow(restaurantId, from, to);
    if (start && end) filter.createdAt = { $gte: start, $lt: end };
    const orders = await Order.find(filter).select('total createdAt').lean();
    const totalRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const byDay = {};
    orders.forEach((o) => {
      const day = businessDayKey(o.createdAt, tz, offset); // outlet's business day
      byDay[day] = (byDay[day] || 0) + (Number(o.total) || 0);
    });
    const daily = Object.entries(byDay)
      .map(([date, revenue]) => ({ date, revenue }))
      .sort((a, b) => a.date.localeCompare(b.date));
    res.json({ totalRevenue, orderCount: orders.length, daily });
  } catch (err) {
    next(err);
  }
}

function buildDishMapFromOrders(orders) {
  const map = {};
  orders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const name = item.name || 'Unknown';
      const id = item.menuItemId?.toString() || name;
      if (!map[id]) {
        map[id] = { menuItemId: item.menuItemId, name, quantity: 0, revenue: 0 };
      }
      map[id].quantity += Number(item.quantity) || 0;
      map[id].revenue += (Number(item.price) || 0) * (Number(item.quantity) || 0);
    });
  });
  return map;
}

function computeDishLabels(dishes, prevQuantityMap, prepTimeMap) {
  const withPrep = dishes.map((d) => {
    const id = d.menuItemId?.toString?.() || d.menuItemId;
    return { ...d, prepTime: prepTimeMap[id] ?? 10 };
  });
  const byQty = [...withPrep].sort((a, b) => b.quantity - a.quantity);
  const topN = Math.max(1, Math.min(5, Math.ceil(byQty.length * 0.1)));
  const starIds = new Set(byQty.slice(0, topN).map((d) => d.menuItemId?.toString?.() || d.menuItemId));
  const quantities = withPrep.map((d) => d.quantity).filter((n) => n > 0);
  const prepTimes = withPrep.map((d) => d.prepTime).filter((n) => n != null);
  const medianQty = quantities.length ? quantities.sort((a, b) => a - b)[Math.floor(quantities.length / 2)] : 0;
  const medianPrep = prepTimes.length ? prepTimes.sort((a, b) => a - b)[Math.floor(prepTimes.length / 2)] : 10;
  const withRevenuePerQty = withPrep.filter((d) => d.quantity > 0).map((d) => ({ ...d, revenuePerQty: d.revenue / d.quantity }));
  const byRevenuePerQty = [...withRevenuePerQty].sort((a, b) => b.revenuePerQty - a.revenuePerQty);
  const highValueTopN = Math.max(1, Math.min(5, Math.ceil(byRevenuePerQty.length * 0.2)));
  const highValueIds = new Set(byRevenuePerQty.slice(0, highValueTopN).map((d) => d.menuItemId?.toString?.() || d.menuItemId));
  return withPrep.map((d) => {
    const id = d.menuItemId?.toString?.() || d.menuItemId;
    const labels = [];
    if (d.quantity === 0) labels.push('Dead');
    else {
      if (starIds.has(id)) labels.push('Star');
      if (prevQuantityMap && (prevQuantityMap[id] ?? 0) < d.quantity) labels.push('Rising');
      if (d.quantity > 0 && d.quantity < 3) labels.push('Slow');
      if (highValueIds.has(id)) labels.push('High Value');
      if (d.quantity >= medianQty && d.prepTime <= medianPrep && d.quantity > 0) labels.push('Quick Win');
    }
    return { ...d, labels };
  });
}

export async function getDishes(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to, labels: labelsParam } = req.query;
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    const { tz, offset, start, end } = await tzWindow(restaurantId, from, to);
    if (start && end) filter.createdAt = { $gte: start, $lt: end };
    const orders = await Order.find(filter).select('items').lean();
    const map = buildDishMapFromOrders(orders);
    let dishes = Object.values(map)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 50);
    const withLabels = labelsParam === 'true' || labelsParam === true;
    if (withLabels) {
      const menuItems = await MenuItem.find({ restaurantId }).select('_id prepTime').lean();
      const prepTimeMap = {};
      menuItems.forEach((m) => {
        prepTimeMap[m._id.toString()] = m.prepTime ?? 10;
      });
      let prevQuantityMap = null;
      if (from && to) {
        const fromDate = new Date(from);
        const toDate = new Date(to);
        const days = Math.round((toDate - fromDate) / (24 * 60 * 60 * 1000)) + 1;
        const toPrev = new Date(fromDate);
        toPrev.setDate(toPrev.getDate() - 1);
        const fromPrev = new Date(toPrev);
        fromPrev.setDate(fromPrev.getDate() - days);
        const prevFilter = {
          restaurantId,
          status: { $in: ['served', 'delivered'] },
          'internal.isInternal': { $ne: true },
          createdAt: { $gte: fromPrev, $lte: toPrev },
        };
        const prevOrders = await Order.find(prevFilter).select('items').lean();
        const prevMap = buildDishMapFromOrders(prevOrders);
        prevQuantityMap = {};
        Object.entries(prevMap).forEach(([id, d]) => {
          prevQuantityMap[id] = d.quantity;
        });
      }
      dishes = computeDishLabels(dishes, prevQuantityMap, prepTimeMap);
    }

    // Movers: single-day = top/quiet by count; multi-day = % change vs the comparison range.
    const qtyThreshold = (q) => q >= 3;
    const curByName = new Map();
    for (const d of dishes) curByName.set(d.name, d.quantity);
    let movers;
    if (start && end && isSingleDay(from, to)) {
      const sorted = [...curByName.entries()].map(([name, qty]) => ({ name, qty, pct: null })).sort((a, b) => b.qty - a.qty);
      movers = { mode: 'count', up: sorted.slice(0, 3), down: sorted.filter((x) => x.qty > 0).slice(-3).reverse() };
    } else if (start && end) {
      const cmp = comparisonYmdRange(String(from).slice(0, 10), String(to).slice(0, 10));
      const cmpStart = dateRangeInTZ(cmp.from, tz, undefined, offset).start;
      const cmpEnd = dateRangeInTZ(cmp.to, tz, undefined, offset).end;
      const prevOrders = await Order.find({
        restaurantId,
        status: { $in: ['served', 'delivered'] },
        'internal.isInternal': { $ne: true },
        createdAt: { $gte: cmpStart, $lt: cmpEnd },
      }).select('items').lean();
      const prevByName = new Map();
      for (const o of prevOrders) for (const it of (o.items || [])) prevByName.set(it.name, (prevByName.get(it.name) || 0) + (Number(it.quantity) || 0));
      const changes = [...curByName.entries()].map(([name, qty]) => {
        const prev = prevByName.get(name) || 0;
        const pct = prev > 0 ? Math.round(((qty - prev) / prev) * 100) : null;
        return { name, qty, pct };
      }).filter((c) => c.pct != null && qtyThreshold(c.qty));
      movers = {
        mode: 'change',
        up: changes.filter((c) => c.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 3),
        down: changes.filter((c) => c.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 3),
      };
    } else {
      movers = { mode: 'count', up: [], down: [] };
    }
    res.json({ dishes, movers });
  } catch (err) {
    next(err);
  }
}

export async function getCustomerSegments(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const orderFilter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
      customerId: { $exists: true, $ne: null },
    };
    if (from || to) {
      orderFilter.createdAt = {};
      if (from) orderFilter.createdAt.$gte = new Date(from);
      if (to) orderFilter.createdAt.$lte = new Date(to);
    }
    const customers = await Customer.find({ restaurantId })
      .select('_id orderCount lastOrderAt lastOrderId')
      .lean();
    const totalCustomers = customers.length;
    const newCustomers = customers.filter((c) => (c.orderCount ?? 0) <= 1).length;
    const returningCustomers = customers.filter((c) => (c.orderCount ?? 0) > 1).length;
    const repeatRate = totalCustomers > 0 ? returningCustomers / totalCustomers : 0;

    const ordersWithCustomer = await Order.find(orderFilter)
      .select('customerId total')
      .lean();
    const ordersByCustomer = new Map();
    ordersWithCustomer.forEach((o) => {
      const cid = o.customerId?.toString?.();
      if (!cid) return;
      const prev = ordersByCustomer.get(cid) || { orderCount: 0, revenue: 0 };
      prev.orderCount += 1;
      prev.revenue += Number(o.total) || 0;
      ordersByCustomer.set(cid, prev);
    });
    const customerIds = [...ordersByCustomer.keys()];
    const customerDocs = await Customer.find({ _id: { $in: customerIds }, restaurantId })
      .select('_id name phone orderCount lastOrderAt')
      .lean();
    const topCustomers = customerDocs
      .map((c) => ({
        _id: c._id,
        name: c.name || '—',
        phone: c.phone ? `${c.phone.slice(0, 4)}****` : '—',
        orderCount: c.orderCount ?? 0,
        lastOrderAt: c.lastOrderAt,
        revenue: ordersByCustomer.get(c._id.toString())?.revenue ?? 0,
      }))
      .sort((a, b) => b.orderCount - a.orderCount)
      .slice(0, 10);

    res.json({
      totalCustomers,
      newCustomers,
      returningCustomers,
      repeatRate: Math.round(repeatRate * 100) / 100,
      topCustomers,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Size/variant breakdown per item (for cafe segment).
 * Returns items with variant distribution: e.g. Cappuccino: Small 23% / Medium 45% / Large 32%
 */
export async function getSizeBreakdown(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    const orders = await Order.find(filter).select('items').lean();
    const byItem = new Map();
    for (const order of orders) {
      for (const item of order.items || []) {
        if (!item.variantLabel) continue;
        const id = item.menuItemId?.toString?.() ?? item.name ?? 'unknown';
        const name = item.name || 'Unknown';
        if (!byItem.has(id)) {
          byItem.set(id, { menuItemId: item.menuItemId, name, byVariant: new Map() });
        }
        const entry = byItem.get(id);
        const label = String(item.variantLabel).trim() || 'Default';
        const qty = Number(item.quantity) || 0;
        entry.byVariant.set(label, (entry.byVariant.get(label) || 0) + qty);
      }
    }
    const items = [];
    for (const entry of byItem.values()) {
      const total = [...entry.byVariant.values()].reduce((s, n) => s + n, 0);
      if (total === 0) continue;
      const variants = [...entry.byVariant.entries()]
        .map(([label, count]) => ({ label, count, pct: Math.round((count / total) * 100) }))
        .sort((a, b) => b.count - a.count);
      items.push({ name: entry.name, menuItemId: entry.menuItemId, total, variants });
    }
    items.sort((a, b) => b.total - a.total);
    res.json(items);
  } catch (err) {
    next(err);
  }
}

const UPSELL_SOURCES = ['upsell', 'checkout_upsell'];

/**
 * Upsell analytics: events (shown/accepted/dismissed), acceptance rate, revenue from upsell items, top pairings, AOV lift.
 */
export async function getUpsellStats(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const dateFilter = {};
    if (from) dateFilter.$gte = new Date(from);
    if (to) dateFilter.$lte = new Date(to);
    const hasDateRange = Object.keys(dateFilter).length > 0;

    const eventFilter = { restaurantId };
    if (hasDateRange) eventFilter.createdAt = dateFilter;

    const [events, orders] = await Promise.all([
      UpsellEvent.find(eventFilter).select('type triggerItemId suggestedItemId createdAt').lean(),
      Order.find({
        restaurantId,
        status: { $in: ['served', 'delivered'] },
        'internal.isInternal': { $ne: true },
        ...(hasDateRange && { createdAt: dateFilter }),
      })
        .select('items total')
        .lean(),
    ]);

    const shown = events.filter((e) => e.type === 'shown').length;
    const accepted = events.filter((e) => e.type === 'accepted').length;
    const dismissed = events.filter((e) => e.type === 'dismissed').length;
    const acceptanceRate = shown > 0 ? Math.round((accepted / shown) * 10000) / 100 : 0;

    let upsellRevenue = 0;
    const ordersWithUpsell = new Set();
    const pairingCounts = new Map();
    for (const order of orders) {
      let orderHasUpsell = false;
      for (const item of order.items || []) {
        if (UPSELL_SOURCES.includes(item.source)) {
          upsellRevenue += (Number(item.price) || 0) * (Number(item.quantity) || 0);
          orderHasUpsell = true;
          const key = `${item.menuItemId?.toString?.() ?? ''}_${item.name ?? ''}`;
          pairingCounts.set(key, (pairingCounts.get(key) || 0) + (Number(item.quantity) || 0));
        }
      }
      if (orderHasUpsell) ordersWithUpsell.add(order._id.toString());
    }

    const acceptedEvents = events.filter((e) => e.type === 'accepted');
    const pairMap = new Map();
    for (const e of acceptedEvents) {
      const trigger = e.triggerItemId?.toString?.() ?? '';
      const suggest = e.suggestedItemId?.toString?.() ?? '';
      if (!trigger || !suggest) continue;
      const key = `${trigger}|${suggest}`;
      pairMap.set(key, (pairMap.get(key) || 0) + 1);
    }
    const topPairingEntries = [...pairMap.entries()]
      .map(([key, count]) => {
        const [triggerItemId, suggestedItemId] = key.split('|');
        return { triggerItemId, suggestedItemId, count };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
    const itemIds = new Set();
    topPairingEntries.forEach((p) => {
      if (p.triggerItemId) itemIds.add(p.triggerItemId);
      if (p.suggestedItemId) itemIds.add(p.suggestedItemId);
    });
    const nameMap = {};
    if (itemIds.size > 0) {
      const items = await MenuItem.find({ _id: { $in: [...itemIds] }, restaurantId })
        .select('_id name')
        .lean();
      items.forEach((m) => {
        nameMap[m._id.toString()] = m.name || '—';
      });
    }
    const topPairings = topPairingEntries.map((p) => ({
      triggerItemId: p.triggerItemId,
      suggestedItemId: p.suggestedItemId,
      triggerItemName: nameMap[p.triggerItemId] || p.triggerItemId,
      suggestedItemName: nameMap[p.suggestedItemId] || p.suggestedItemId,
      count: p.count,
    }));

    const ordersWithUpsellIds = [...ordersWithUpsell];
    const withUpsellOrders = orders.filter((o) => ordersWithUpsellIds.includes(o._id.toString()));
    const withoutUpsellOrders = orders.filter((o) => !ordersWithUpsellIds.includes(o._id.toString()));
    const aovWithUpsell = withUpsellOrders.length > 0
      ? withUpsellOrders.reduce((s, o) => s + (Number(o.total) || 0), 0) / withUpsellOrders.length
      : 0;
    const aovWithoutUpsell = withoutUpsellOrders.length > 0
      ? withoutUpsellOrders.reduce((s, o) => s + (Number(o.total) || 0), 0) / withoutUpsellOrders.length
      : 0;
    const aovLift = aovWithoutUpsell > 0
      ? Math.round(((aovWithUpsell - aovWithoutUpsell) / aovWithoutUpsell) * 10000) / 100
      : 0;

    res.json({
      shown,
      accepted,
      dismissed,
      acceptanceRate,
      upsellRevenue,
      aovWithUpsell: Math.round(aovWithUpsell * 100) / 100,
      aovWithoutUpsell: Math.round(aovWithoutUpsell * 100) / 100,
      aovLift,
      topPairings,
    });
  } catch (err) {
    next(err);
  }
}

// ---------- Per-dish Profitability ----------

export async function getDishProfitability(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }

    const [orders, recipes, menuItems] = await Promise.all([
      Order.find(filter).select('items').lean(),
      Recipe.find({ restaurantId }).lean(),
      MenuItem.find({ restaurantId }).select('_id name category price').lean(),
    ]);

    const costMap = {};
    for (const r of recipes) {
      costMap[r.menuItemId.toString()] = r.calculatedCost || 0;
    }

    const nameMap = {};
    const categoryMap = {};
    const priceMap = {};
    for (const m of menuItems) {
      const id = m._id.toString();
      nameMap[id] = m.name;
      categoryMap[id] = m.category;
      priceMap[id] = m.price;
    }

    const dishStats = {};
    for (const order of orders) {
      for (const item of order.items || []) {
        const id = item.menuItemId?.toString() || item.name;
        if (!dishStats[id]) {
          dishStats[id] = {
            menuItemId: item.menuItemId,
            name: nameMap[id] || item.name || 'Unknown',
            category: categoryMap[id] || '',
            totalQty: 0,
            totalRevenue: 0,
            costPerUnit: costMap[id] || 0,
            totalCost: 0,
          };
        }
        const qty = Number(item.quantity) || 0;
        const price = Number(item.price) || 0;
        dishStats[id].totalQty += qty;
        dishStats[id].totalRevenue += price * qty;
        dishStats[id].totalCost += (costMap[id] || 0) * qty;
      }
    }

    const dishes = Object.values(dishStats).map((d) => ({
      ...d,
      profit: Math.round((d.totalRevenue - d.totalCost) * 100) / 100,
      marginPct: d.totalRevenue > 0 ? Math.round(((d.totalRevenue - d.totalCost) / d.totalRevenue) * 100) : 0,
    })).sort((a, b) => b.profit - a.profit);

    res.json(dishes);
  } catch (err) {
    next(err);
  }
}

// ---------- Menu Engineering Matrix (Star / Plow Horse / Puzzle / Dog) ----------

export async function getMenuMatrix(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const { from, to } = req.query;
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }

    const [orders, recipes, menuItems] = await Promise.all([
      Order.find(filter).select('items').lean(),
      Recipe.find({ restaurantId }).lean(),
      MenuItem.find({ restaurantId }).select('_id name category price').lean(),
    ]);

    const costMap = {};
    for (const r of recipes) {
      costMap[r.menuItemId.toString()] = r.calculatedCost || 0;
    }

    const nameMap = {};
    const priceMapById = {};
    for (const m of menuItems) {
      const id = m._id.toString();
      nameMap[id] = m.name;
      priceMapById[id] = m.price;
    }

    const dishMap = {};
    for (const order of orders) {
      for (const item of order.items || []) {
        const id = item.menuItemId?.toString() || item.name;
        if (!dishMap[id]) {
          dishMap[id] = { menuItemId: item.menuItemId, name: nameMap[id] || item.name || 'Unknown', popularity: 0, contribution: 0 };
        }
        const qty = Number(item.quantity) || 0;
        const price = Number(item.price) || 0;
        const cost = costMap[id] || 0;
        dishMap[id].popularity += qty;
        dishMap[id].contribution += (price - cost) * qty;
      }
    }

    const dishes = Object.values(dishMap).filter((d) => d.popularity > 0);
    if (dishes.length === 0) return res.json({ matrix: [], avgPopularity: 0, avgContribution: 0 });

    const avgPopularity = dishes.reduce((s, d) => s + d.popularity, 0) / dishes.length;
    const avgContribution = dishes.reduce((s, d) => s + d.contribution, 0) / dishes.length;

    const matrix = dishes.map((d) => {
      const highPop = d.popularity >= avgPopularity;
      const highProfit = d.contribution >= avgContribution;
      let quadrant;
      if (highPop && highProfit) quadrant = 'Star';
      else if (highPop && !highProfit) quadrant = 'Plow Horse';
      else if (!highPop && highProfit) quadrant = 'Puzzle';
      else quadrant = 'Dog';

      return {
        ...d,
        contribution: Math.round(d.contribution * 100) / 100,
        quadrant,
      };
    }).sort((a, b) => b.contribution - a.contribution);

    res.json({ matrix, avgPopularity: Math.round(avgPopularity), avgContribution: Math.round(avgContribution * 100) / 100 });
  } catch (err) {
    next(err);
  }
}

// ---------- Smart Purchase Suggestions ----------

export async function getPurchaseSuggestions(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);

    const ingredients = await Ingredient.find({ restaurantId, isActive: true }).lean();
    const recipes = await Recipe.find({ restaurantId }).lean();

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const orders = await Order.find({
      restaurantId,
      status: { $in: ['served', 'delivered'] },
      'internal.isInternal': { $ne: true },
      createdAt: { $gte: thirtyDaysAgo },
    }).select('items').lean();

    const menuItemQtyMap = {};
    for (const order of orders) {
      for (const item of order.items || []) {
        const id = item.menuItemId?.toString();
        if (id) menuItemQtyMap[id] = (menuItemQtyMap[id] || 0) + (Number(item.quantity) || 0);
      }
    }

    const ingredientUsage = {};
    for (const recipe of recipes) {
      const menuId = recipe.menuItemId.toString();
      const orderQty = menuItemQtyMap[menuId] || 0;
      if (orderQty === 0) continue;

      for (const ri of recipe.ingredients) {
        const ingId = ri.ingredientId.toString();
        const usage = (ri.quantity * orderQty) / (recipe.yield || 1);
        ingredientUsage[ingId] = (ingredientUsage[ingId] || 0) + usage;
      }
    }

    const suggestions = ingredients
      .filter((ing) => {
        const usage = ingredientUsage[ing._id.toString()] || 0;
        const dailyRate = usage / 30;
        const daysOfStock = dailyRate > 0 ? ing.currentStock / dailyRate : Infinity;
        return daysOfStock <= 7 || (ing.minimumStock > 0 && ing.currentStock <= ing.minimumStock);
      })
      .map((ing) => {
        const usage = ingredientUsage[ing._id.toString()] || 0;
        const dailyRate = usage / 30;
        const daysOfStock = dailyRate > 0 ? Math.round(ing.currentStock / dailyRate) : null;
        const suggestedQty = dailyRate > 0 ? Math.ceil(dailyRate * 7) - Math.max(0, ing.currentStock) : ing.minimumStock - ing.currentStock;

        return {
          ingredientId: ing._id,
          name: ing.name,
          unit: ing.unit,
          currentStock: ing.currentStock,
          minimumStock: ing.minimumStock,
          costPerUnit: ing.costPerUnit,
          dailyUsageRate: Math.round(dailyRate * 100) / 100,
          daysOfStockLeft: daysOfStock,
          suggestedOrderQty: Math.max(0, Math.ceil(suggestedQty)),
          estimatedCost: Math.round(Math.max(0, suggestedQty) * ing.costPerUnit * 100) / 100,
        };
      })
      .sort((a, b) => (a.daysOfStockLeft ?? Infinity) - (b.daysOfStockLeft ?? Infinity));

    res.json(suggestions);
  } catch (err) {
    next(err);
  }
}
