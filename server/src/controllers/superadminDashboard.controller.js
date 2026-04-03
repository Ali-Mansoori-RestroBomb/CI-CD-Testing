// server/src/controllers/superadminDashboard.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Complaint from '../models/Complaint.js';
import AuditLog from '../models/AuditLog.js';

export async function getDashboard(req, res, next) {
  try {
    const includeTest = req.query.includeTestStores === 'true';
    const testFilter = includeTest ? {} : { isTestStore: { $ne: true } };
    const role = req.user.role;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart - 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

    // --- Key metrics ---
    const restaurants = await Restaurant.find(testFilter)
      .select('name plan segment isSuspended paymentStatus healthScore createdAt ownerLastLoginAt')
      .lean();

    const active = restaurants.filter((r) => r.plan?.isActive && !r.isSuspended);
    const trials = restaurants.filter((r) => !r.plan?.isActive && r.plan?.trialEndsAt && !r.isSuspended);
    const suspended = restaurants.filter((r) => r.isSuspended);

    const totalRestaurants = active.length + trials.length + suspended.length;
    const newThisMonth = restaurants.filter(
      (r) => new Date(r.createdAt) >= new Date(now.getFullYear(), now.getMonth(), 1)
    ).length;

    // MRR (root only)
    let mrr = 0;
    let pendingPayments = 0;
    if (role === 'root') {
      for (const r of active) {
        const price = r.plan?.customMonthlyPrice ?? 0;
        if (r.plan?.billingInterval === 'yearly') mrr += price / 12;
        else mrr += price;
      }
      pendingPayments = restaurants.filter((r) => r.paymentStatus === 'overdue').length;
    }

    // Orders today (root, support)
    let ordersToday = 0;
    let ordersYesterday = 0;
    if (role === 'root' || role === 'support') {
      const restaurantIds = restaurants.map((r) => r._id);
      [ordersToday, ordersYesterday] = await Promise.all([
        Order.countDocuments({ restaurantId: { $in: restaurantIds }, createdAt: { $gte: todayStart } }),
        Order.countDocuments({
          restaurantId: { $in: restaurantIds },
          createdAt: { $gte: yesterdayStart, $lt: todayStart },
        }),
      ]);
    }

    // Trials expiring in 7 days
    const expiringTrials = trials
      .filter((r) => {
        if (!r.plan?.trialEndsAt) return false;
        const trialEnd = new Date(r.plan.trialEndsAt);
        return trialEnd > now && trialEnd <= new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      })
      .map((r) => ({
        _id: r._id,
        name: r.name,
        daysLeft: Math.ceil((new Date(r.plan.trialEndsAt) - now) / (24 * 60 * 60 * 1000)),
      }));

    // --- Needs attention ---
    const needsAttention = [];

    // Overdue payments (root)
    if (role === 'root') {
      restaurants
        .filter((r) => r.paymentStatus === 'overdue')
        .forEach((r) => needsAttention.push({ type: 'overdue', name: r.name, _id: r._id }));
    }

    // Inactive restaurants (7 days no orders, root + support)
    if (role === 'root' || role === 'support') {
      const restaurantIds = restaurants.map((r) => r._id);
      const recentOrderRestaurants = await Order.distinct('restaurantId', {
        restaurantId: { $in: restaurantIds },
        createdAt: { $gte: sevenDaysAgo },
      });
      const recentSet = new Set(recentOrderRestaurants.map((id) => id.toString()));
      active
        .filter((r) => !recentSet.has(r._id.toString()))
        .forEach((r) => needsAttention.push({ type: 'inactive', name: r.name, _id: r._id }));
    }

    // Escalated complaints (root + support)
    if (role === 'root' || role === 'support') {
      const escalated = await Complaint.find({ status: 'escalated' })
        .populate('restaurantId', 'name')
        .select('category restaurantId createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
      escalated.forEach((c) =>
        needsAttention.push({
          type: 'escalated_complaint',
          name: c.restaurantId?.name || 'Unknown',
          _id: c.restaurantId?._id,
          category: c.category,
          complaintId: c._id,
        })
      );
    }

    // Low health score (root + support)
    if (role === 'root' || role === 'support') {
      restaurants
        .filter((r) => r.healthScore != null && r.healthScore < 40 && !r.isSuspended)
        .forEach((r) =>
          needsAttention.push({ type: 'low_health', name: r.name, _id: r._id, healthScore: r.healthScore })
        );
    }

    // --- Recent activity ---
    const recentActivity = await AuditLog.find()
      .sort({ timestamp: -1 })
      .limit(20)
      .select('adminName action targetLabel timestamp category')
      .lean();

    // --- Revenue by segment (root only) ---
    let revenueBySegment = [];
    if (role === 'root') {
      const segmentMap = {};
      for (const r of active) {
        const seg = r.segment || 'other';
        segmentMap[seg] = (segmentMap[seg] || 0) + (r.plan?.customMonthlyPrice ?? 0);
      }
      revenueBySegment = Object.entries(segmentMap)
        .map(([segment, revenue]) => ({ segment, revenue }))
        .sort((a, b) => b.revenue - a.revenue);
    }

    // --- Build response based on role ---
    const data = {
      totalRestaurants,
      newThisMonth,
      activeTrials: trials.length,
      expiringTrials: role === 'root' || role === 'sales' ? expiringTrials : [],
      needsAttention: needsAttention.slice(0, 15),
      recentActivity,
    };

    if (role === 'root') {
      data.mrr = Math.round(mrr);
      data.pendingPayments = pendingPayments;
      data.ordersToday = ordersToday;
      data.ordersYesterday = ordersYesterday;
      data.revenueBySegment = revenueBySegment;
    }
    if (role === 'support') {
      data.ordersToday = ordersToday;
      data.ordersYesterday = ordersYesterday;
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
}
