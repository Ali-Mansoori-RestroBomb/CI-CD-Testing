import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Alert from '../models/Alert.js';

export async function runAlertCron() {
  const now = new Date();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(now - 14 * 24 * 60 * 60 * 1000);
  const threeDaysFromNow = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  const restaurants = await Restaurant.find({ isTestStore: { $ne: true }, isSuspended: { $ne: true } })
    .select('name plan healthScore healthScoreHistory ownerLastLoginAt')
    .lean();

  const alerts = [];

  for (const r of restaurants) {
    const rid = r._id;

    // 1. No orders in 7 days (only if had orders before)
    const recentOrderCount = await Order.countDocuments({
      restaurantId: rid,
      createdAt: { $gte: sevenDaysAgo },
    });
    if (recentOrderCount === 0) {
      const hasAnyOrders = await Order.exists({ restaurantId: rid });
      if (hasAnyOrders) {
        alerts.push({
          type: 'no_orders', restaurantId: rid, restaurantName: r.name,
          message: `${r.name} went silent — 0 orders in 7 days`, severity: 'critical',
        });
      }
    }

    // 2. Order volume drop >50% week-over-week
    if (recentOrderCount > 0) {
      const prevWeekCount = await Order.countDocuments({
        restaurantId: rid,
        createdAt: { $gte: fourteenDaysAgo, $lt: sevenDaysAgo },
      });
      if (prevWeekCount > 0 && recentOrderCount < prevWeekCount * 0.5) {
        const dropPct = Math.round((1 - recentOrderCount / prevWeekCount) * 100);
        alerts.push({
          type: 'volume_drop', restaurantId: rid, restaurantName: r.name,
          message: `Orders dropped ${dropPct}% at ${r.name}`, severity: 'warning',
        });
      }
    }

    // 3. Owner not logging in for 14 days
    if (r.ownerLastLoginAt && new Date(r.ownerLastLoginAt) < fourteenDaysAgo) {
      alerts.push({
        type: 'no_login', restaurantId: rid, restaurantName: r.name,
        message: `Owner hasn't logged in for 2+ weeks`, severity: 'warning',
      });
    }

    // 4. Health score decline (green to red)
    if (r.healthScoreHistory?.length >= 2) {
      const latest = r.healthScoreHistory[r.healthScoreHistory.length - 1];
      const previous = r.healthScoreHistory[r.healthScoreHistory.length - 2];
      if (previous.score >= 70 && latest.score < 40) {
        alerts.push({
          type: 'health_decline', restaurantId: rid, restaurantName: r.name,
          message: `Health score dropped to ${latest.score} (was ${previous.score})`, severity: 'critical',
        });
      }
    }

    // 5. Trial expiring in 3 days, not converted
    if (r.plan?.trialEndsAt && !r.plan?.isActive) {
      const trialEnd = new Date(r.plan.trialEndsAt);
      if (trialEnd > now && trialEnd <= threeDaysFromNow) {
        const daysLeft = Math.ceil((trialEnd - now) / (24 * 60 * 60 * 1000));
        alerts.push({
          type: 'trial_expiring', restaurantId: rid, restaurantName: r.name,
          message: `Trial expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}, no conversion signal`, severity: 'warning',
        });
      }
    }
  }

  // Deduplicate: skip if same type+restaurant alert exists undismissed in last 24h
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
  let created = 0;
  for (const alert of alerts) {
    const exists = await Alert.exists({
      type: alert.type, restaurantId: alert.restaurantId,
      dismissedBy: null, createdAt: { $gte: oneDayAgo },
    });
    if (!exists) {
      await Alert.create(alert);
      created++;
    }
  }

  console.log(`[AlertCron] Evaluated ${restaurants.length} restaurants, created ${created} new alerts`);
}
