// server/src/services/healthScore.service.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Complaint from '../models/Complaint.js';
import { PLAN_FEATURES } from '../config/plans.js';
import MenuItem from '../models/MenuItem.js';
import Staff from '../models/Staff.js';
import Table from '../models/Table.js';

/**
 * Compute health score (0-100) for a single restaurant.
 *
 * | Signal           | Weight |
 * |------------------|--------|
 * | Order activity   | 30%    |
 * | Feature adoption | 25%    |
 * | Last login       | 20%    |
 * | Payment status   | 15%    |
 * | Complaint rate   | 10%    |
 */
export async function computeHealthScore(restaurant) {
  const rid = restaurant._id;
  const now = new Date();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

  // --- Order activity (30%) ---
  const [recentOrders, monthOrders] = await Promise.all([
    Order.countDocuments({
      restaurantId: rid,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: sevenDaysAgo },
    }),
    Order.countDocuments({
      restaurantId: rid,
      status: { $in: ['served', 'delivered'] },
      createdAt: { $gte: thirtyDaysAgo },
    }),
  ]);
  const weeklyAvg = monthOrders > 0 ? (monthOrders / 30) * 7 : 0;
  let orderScore;
  if (recentOrders === 0) {
    orderScore = 0;
  } else if (weeklyAvg === 0) {
    orderScore = 100;
  } else {
    orderScore = Math.min(100, Math.round((recentOrders / weeklyAvg) * 100));
  }

  // --- Feature adoption (25%) ---
  const tier = restaurant.plan?.tier || 'starter';
  const planFeatures = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const overrides = restaurant.plan?.featureOverrides || {};
  const enabledFeatures = Object.keys(planFeatures).filter(
    (k) => k !== 'tableLimit' && k !== 'orderLimit' && (overrides[k] === true || (overrides[k] !== false && planFeatures[k] === true))
  );
  let usedCount = 0;
  if (enabledFeatures.length > 0) {
    const [menuCount, staffCount, tableCount] = await Promise.all([
      MenuItem.countDocuments({ restaurantId: rid }),
      Staff.countDocuments({ restaurantId: rid }),
      Table.countDocuments({ restaurantId: rid }),
    ]);
    if (menuCount > 0) usedCount++;
    if (staffCount > 0) usedCount++;
    if (tableCount > 0) usedCount++;
    if (recentOrders > 0) usedCount++;
    if (restaurant.settings?.deliveryEnabled) usedCount++;
  }
  const featureScore = enabledFeatures.length > 0
    ? Math.min(100, Math.round((usedCount / Math.min(enabledFeatures.length, 5)) * 100))
    : 50;

  // --- Last login (20%) ---
  let loginScore = 0;
  if (restaurant.ownerLastLoginAt) {
    const daysSinceLogin = (now - new Date(restaurant.ownerLastLoginAt)) / (24 * 60 * 60 * 1000);
    if (daysSinceLogin <= 1) loginScore = 100;
    else if (daysSinceLogin <= 3) loginScore = 80;
    else if (daysSinceLogin <= 7) loginScore = 60;
    else if (daysSinceLogin <= 14) loginScore = 30;
    else loginScore = 0;
  }

  // --- Payment status (15%) ---
  let paymentScore;
  const ps = restaurant.paymentStatus || 'current';
  if (ps === 'current') paymentScore = 100;
  else if (ps === 'grace') paymentScore = 50;
  else if (ps === 'overdue') paymentScore = 0;
  else paymentScore = 50; // trial

  if (!restaurant.plan?.isActive && restaurant.plan?.trialEndsAt) {
    paymentScore = 50; // trial
  }

  // --- Complaint rate (10%) ---
  const totalOrders = monthOrders || 1;
  const complaintCount = await Complaint.countDocuments({
    restaurantId: rid,
    createdAt: { $gte: thirtyDaysAgo },
  });
  const complaintRate = (complaintCount / totalOrders) * 100;
  let complaintScore;
  if (complaintRate === 0) complaintScore = 100;
  else if (complaintRate < 2) complaintScore = 80;
  else if (complaintRate < 5) complaintScore = 50;
  else complaintScore = 0;

  // --- Weighted total ---
  const total = Math.round(
    orderScore * 0.3 +
    featureScore * 0.25 +
    loginScore * 0.2 +
    paymentScore * 0.15 +
    complaintScore * 0.1
  );

  return Math.max(0, Math.min(100, total));
}

/**
 * Run health score computation for ALL non-test restaurants.
 * Called daily by cron.
 */
export async function runHealthScoreCron() {
  const today = new Date().toISOString().slice(0, 10);
  const restaurants = await Restaurant.find({ isTestStore: { $ne: true } })
    .select('_id plan settings paymentStatus ownerLastLoginAt')
    .lean();

  console.log(`[healthScore] Computing scores for ${restaurants.length} restaurants`);

  for (const r of restaurants) {
    try {
      const score = await computeHealthScore(r);
      await Restaurant.updateOne(
        { _id: r._id },
        {
          $set: { healthScore: score },
          $push: {
            healthScoreHistory: {
              $each: [{ score, date: today }],
              $slice: -30,
            },
          },
        }
      );
    } catch (err) {
      console.error(`[healthScore] Failed for ${r._id}:`, err.message);
    }
  }

  console.log('[healthScore] Cron complete');
}
