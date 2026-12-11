import Payment from '../models/Payment.js';
import Restaurant from '../models/Restaurant.js';
import MrrSnapshot from '../models/MrrSnapshot.js';
import { parsePagination, paginated } from '../utils/pagination.js';

export async function recordPayment(req, res, next) {
  try {
    const { restaurantId, amount, method, reference, periodStart, periodEnd, receivedDate, notes } = req.body;
    if (!restaurantId || !amount || !method || !periodStart || !periodEnd) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const payment = await Payment.create({
      restaurantId,
      amount,
      method,
      reference,
      periodStart,
      periodEnd,
      receivedDate: receivedDate || new Date(),
      notes,
      recordedBy: req.user.id,
      recordedByName: req.user.displayName || req.user.email || 'Admin',
    });

    // Auto-update paymentStatus if overdue/grace and payment covers the period
    if (restaurant.paymentStatus === 'overdue' || restaurant.paymentStatus === 'grace') {
      const pEnd = new Date(periodEnd);
      const currentEnd = restaurant.plan?.currentPeriodEndsAt;
      if (currentEnd && pEnd >= currentEnd) {
        restaurant.paymentStatus = 'current';
      }
    }

    // Extend currentPeriodEndsAt if payment covers a later period
    const pEnd = new Date(periodEnd);
    if (!restaurant.plan.currentPeriodEndsAt || pEnd > restaurant.plan.currentPeriodEndsAt) {
      restaurant.plan.currentPeriodEndsAt = pEnd;
    }

    // Add to activity timeline
    restaurant.activityTimeline = restaurant.activityTimeline || [];
    const timelineEntry = {
      type: 'payment_recorded',
      description: `Payment ₹${amount} via ${method}${reference ? ` (${reference})` : ''}`,
      adminId: req.user.id,
      adminName: req.user.displayName || req.user.email || 'Admin',
      timestamp: new Date(),
      details: { amount, method, reference, periodStart, periodEnd },
    };
    await Restaurant.updateOne(
      { _id: restaurant._id },
      {
        $set: {
          paymentStatus: restaurant.paymentStatus,
          'plan.currentPeriodEndsAt': restaurant.plan.currentPeriodEndsAt,
        },
        $push: { activityTimeline: { $each: [timelineEntry], $slice: -50 } },
      }
    );

    await req.audit('payment.record', 'financial', 'restaurant', restaurantId, restaurant.name, {
      after: { paymentId: payment._id, amount, method },
    });

    res.status(201).json(payment);
  } catch (err) { next(err); }
}

export async function listPayments(req, res, next) {
  try {
    const { restaurantId, method, startDate, endDate } = req.query;
    const filter = {};
    if (restaurantId) filter.restaurantId = restaurantId;
    if (method) filter.method = method;
    if (startDate || endDate) {
      filter.receivedDate = {};
      if (startDate) filter.receivedDate.$gte = new Date(startDate);
      if (endDate) filter.receivedDate.$lte = new Date(endDate);
    }

    const { page, limit, skip } = parsePagination(req.query);

    // receivedDate (not createdAt) is the meaningful "when" for a financial record — a
    // backdated entry should still sort by the period it was received in, so this stays
    // the explicit sort rather than the pagination contract's generic default.
    const [total, sumAgg, payments] = await Promise.all([
      Payment.countDocuments(filter),
      Payment.aggregate([{ $match: filter }, { $group: { _id: null, sum: { $sum: '$amount' } } }]),
      Payment.find(filter)
        .populate('restaurantId', 'name')
        .sort({ receivedDate: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    // sumAmount is the total ₹ across every matching payment (not just this page) — the old
    // endpoint's `total` was actually this sum, computed only over whatever slice it fetched.
    // `total` now means "matching document count" to match the shared pagination envelope;
    // sumAmount keeps the ₹ figure the Payments page displays, computed over the full filter.
    res.json({ ...paginated(payments, total, { page, limit }), sumAmount: sumAgg[0]?.sum || 0 });
  } catch (err) { next(err); }
}

export async function deletePayment(req, res, next) {
  try {
    const payment = await Payment.findById(req.params.paymentId);
    if (!payment) return res.status(404).json({ error: 'Payment not found' });

    await Payment.deleteOne({ _id: payment._id });

    await req.audit('payment.delete', 'financial', 'restaurant', payment.restaurantId, '', {
      after: { paymentId: payment._id, amount: payment.amount },
    });

    res.json({ ok: true });
  } catch (err) { next(err); }
}

export async function getRevenue(req, res, next) {
  try {
    // MRR: sum of customMonthlyPrice for active non-test restaurants
    const restaurants = await Restaurant.find({
      'plan.isActive': true,
      isTestStore: { $ne: true },
    }).select('plan segment').lean();

    let mrr = 0;
    let trialPotentialMrr = 0;
    const bySegment = {};
    const byTier = {};

    for (const r of restaurants) {
      const tier = r.plan?.tier || 'starter';
      const price = r.plan?.customMonthlyPrice || 0;
      const monthly = r.plan?.billingInterval === 'yearly' ? Math.round(price / 12) : price;
      const isTrial = r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > new Date();

      if (isTrial) {
        trialPotentialMrr += monthly;
        continue;
      }
      mrr += monthly;
      const seg = r.segment || 'other';
      bySegment[seg] = (bySegment[seg] || 0) + monthly;
      byTier[tier] = (byTier[tier] || 0) + monthly;
    }

    // MRR snapshots for trend chart
    const snapshots = await MrrSnapshot.find().sort({ month: -1 }).limit(6).lean();

    // Overdue restaurants
    const overdue = await Restaurant.find({
      paymentStatus: { $in: ['overdue', 'grace'] },
      isTestStore: { $ne: true },
    }).select('name segment plan.tier plan.currentPeriodEndsAt paymentStatus').lean();

    res.json({
      mrr,
      trialPotentialMrr,
      bySegment,
      byTier,
      snapshots: snapshots.reverse(),
      overdue,
      restaurantCount: restaurants.length,
    });
  } catch (err) { next(err); }
}
