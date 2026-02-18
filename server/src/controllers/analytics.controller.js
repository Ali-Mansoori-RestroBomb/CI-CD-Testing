import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';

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
    const filter = {
      restaurantId,
      status: { $in: ['served', 'delivered'] },
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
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
      const day = new Date(o.createdAt).toISOString().slice(0, 10);
      byDay[day] = (byDay[day] || 0) + (Number(o.total) || 0);
      countByDay[day] = (countByDay[day] || 0) + 1;
      const hour = new Date(o.createdAt).getUTCHours();
      bySlot[getTimeSlot(hour)] += Number(o.total) || 0;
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
    res.json({
      totalRevenue,
      orderCount,
      daily,
      aov,
      orderVolumeByDay,
      revenueByTimeSlot,
      revenueByTable,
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
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    const orders = await Order.find(filter).select('total createdAt').lean();
    const totalRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const byDay = {};
    orders.forEach((o) => {
      const day = new Date(o.createdAt).toISOString().slice(0, 10);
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
    };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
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
    res.json(dishes);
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
