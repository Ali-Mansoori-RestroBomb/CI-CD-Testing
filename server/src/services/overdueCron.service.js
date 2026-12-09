import Restaurant from '../models/Restaurant.js';
import MrrSnapshot from '../models/MrrSnapshot.js';

/**
 * Daily: check each active restaurant's payment period.
 * If currentPeriodEndsAt < today and no recent payment → mark overdue.
 * After 15 days of overdue → mark grace.
 */
export async function runOverdueCron() {
  const now = new Date();
  const restaurants = await Restaurant.find({
    'plan.isActive': true,
    isTestStore: { $ne: true },
  }).select('_id plan paymentStatus').lean();

  let overdueCount = 0;
  let graceCount = 0;

  for (const r of restaurants) {
    const periodEnd = r.plan?.currentPeriodEndsAt;
    if (!periodEnd) continue;
    if (new Date(periodEnd) >= now) {
      // Period still valid — ensure status is current
      if (r.paymentStatus !== 'current') {
        await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'current' } });
      }
      continue;
    }

    // Period expired
    const daysPastDue = Math.floor((now - new Date(periodEnd)) / (24 * 60 * 60 * 1000));

    if (daysPastDue >= 15 && r.paymentStatus !== 'grace') {
      await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'grace' } });
      graceCount++;
    } else if (daysPastDue < 15 && r.paymentStatus !== 'overdue') {
      await Restaurant.updateOne({ _id: r._id }, { $set: { paymentStatus: 'overdue' } });
      overdueCount++;
    }
  }

  if (overdueCount > 0 || graceCount > 0) {
    console.log(`[overdue-cron] Marked ${overdueCount} overdue, ${graceCount} grace`);
  }
}

/**
 * Monthly (1st): snapshot current MRR for trend chart.
 */
export async function runMrrSnapshotCron() {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  // Skip if already taken this month
  const existing = await MrrSnapshot.findOne({ month });
  if (existing) return;

  const restaurants = await Restaurant.find({
    'plan.isActive': true,
    isTestStore: { $ne: true },
  }).select('plan segment').lean();

  let mrr = 0;
  const bySegment = {};
  const byTier = {};
  let count = 0;

  for (const r of restaurants) {
    const isTrial = r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > now;
    if (isTrial) continue;

    const price = r.plan?.customMonthlyPrice || 0;
    const monthly = r.plan?.billingInterval === 'yearly' ? Math.round(price / 12) : price;
    mrr += monthly;
    count++;

    const seg = r.segment || 'other';
    bySegment[seg] = (bySegment[seg] || 0) + monthly;
    const tier = r.plan?.tier || 'starter';
    byTier[tier] = (byTier[tier] || 0) + monthly;
  }

  await MrrSnapshot.create({ month, mrr, restaurantCount: count, bySegment, byTier });
  console.log(`[mrr-snapshot] Saved ${month}: ₹${mrr} from ${count} restaurants`);
}
