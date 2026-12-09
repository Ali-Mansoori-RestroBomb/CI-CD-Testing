// server/src/controllers/superadminDashboard.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import Complaint from '../models/Complaint.js';
import AuditLog from '../models/AuditLog.js';

/**
 * Superadmin dashboard.
 *
 * This used to pull every restaurant document into Node and derive the buckets,
 * MRR and segment revenue with JS `filter`/`for` passes — cost grew linearly with
 * the tenant count on a page every admin loads. The same numbers now come from a
 * single `$facet` aggregation (the idiom todayReport.controller.js established),
 * so the per-restaurant work happens in the DB and Node only receives the rollups.
 *
 * The response shape and every value are unchanged — `superadminDashboard.parity.test.js`
 * was written against the old implementation and pins the contract.
 *
 * Role gating (unchanged): root sees financials + order counts; support sees order
 * counts but no money; sales sees expiring trials only. Facets the caller's role
 * cannot see are not added to the pipeline at all, so no role pays for another's data.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const ATTENTION_LIMIT = 15; // needsAttention is sliced to this, so no source needs more

/**
 * Every needsAttention source is capped in the DB, so its traversal order decides
 * *which* stores an operator sees, not merely the sequence they appear in. The JS
 * this replaced took whatever order the collection scan happened to yield, which is
 * not a contract anyone can restore — so each source now sorts by name explicitly.
 * Stable across index changes, planner choices (COLLSCAN vs IXSCAN) and _id shape,
 * and predictable for a human reading down the list.
 * Deliberate improvement over the old arbitrary order, not a parity break.
 */
const byNameCapped = [{ $sort: { name: 1 } }, { $limit: ATTENTION_LIMIT }];

/**
 * "Active" = a live plan that is not suspended.
 * Written with the bare field path / `$not` rather than `$eq: true` so that the
 * truthiness rules match the JS this replaced (missing, null, false and 0 are all
 * falsy in both) instead of demanding an exact boolean.
 */
const ACTIVE_EXPR = { $and: ['$plan.isActive', { $not: ['$isSuspended'] }] };

/** "Trial" = no live plan, a trial end date on file, not suspended. */
const TRIAL_EXPR = {
  $and: [{ $not: ['$plan.isActive'] }, '$plan.trialEndsAt', { $not: ['$isSuspended'] }],
};

export async function getDashboard(req, res, next) {
  try {
    const includeTest = req.query.includeTestStores === 'true';
    const testFilter = includeTest ? {} : { isTestStore: { $ne: true } };
    const role = req.user.role;
    const isRoot = role === 'root';
    const seesOps = role === 'root' || role === 'support'; // order + support signals
    const seesTrials = role === 'root' || role === 'sales';

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart - DAY_MS);
    const sevenDaysAgo = new Date(now - 7 * DAY_MS);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sevenDaysAhead = new Date(now.getTime() + 7 * DAY_MS);

    // --- One pass over restaurants, in the DB ---------------------------------
    const facetSpec = {
      // Bucket counts. total is deliberately NOT a document count: a store with an
      // inactive plan, no trialEndsAt and no suspension belongs to no bucket and has
      // always been excluded from totalRestaurants.
      counts: [
        {
          $group: {
            _id: null,
            active: { $sum: { $cond: [ACTIVE_EXPR, 1, 0] } },
            trials: { $sum: { $cond: [TRIAL_EXPR, 1, 0] } },
            suspended: { $sum: { $cond: ['$isSuspended', 1, 0] } },
            overdue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'overdue'] }, 1, 0] } },
            newThisMonth: { $sum: { $cond: [{ $gte: ['$createdAt', monthStart] }, 1, 0] } },
          },
        },
      ],
    };

    if (isRoot) {
      // revenue = the raw monthly price (what the segment chart has always shown).
      // mrr = the same money normalised, yearly plans divided by 12. They differ on
      // purpose; summing `mrr` here reproduces the old whole-platform MRR exactly.
      const price = { $ifNull: ['$plan.customMonthlyPrice', 0] };
      facetSpec.revenueBySegment = [
        { $match: { $expr: ACTIVE_EXPR } },
        {
          $group: {
            _id: { $ifNull: ['$segment', 'other'] },
            revenue: { $sum: price },
            mrr: {
              $sum: {
                $cond: [
                  { $eq: ['$plan.billingInterval', 'yearly'] },
                  { $divide: [price, 12] },
                  price,
                ],
              },
            },
          },
        },
        { $project: { _id: 0, segment: '$_id', revenue: 1, mrr: 1 } },
        // Segment is a tiebreaker only: $sort makes no stability promise on equal keys,
        // and the JS sort this replaced fell back to scan order, which is not reproducible.
        // Alphabetical keeps the chart from reshuffling between identical requests.
        { $sort: { revenue: -1, segment: 1 } },
      ];
      // $project before $sort so the top-15 sort only carries { _id, name }.
      facetSpec.overdueStores = [
        { $match: { paymentStatus: 'overdue' } },
        { $project: { name: 1 } },
        ...byNameCapped,
      ];
    }

    if (seesTrials) {
      facetSpec.expiringTrials = [
        {
          $match: {
            $expr: {
              $and: [
                TRIAL_EXPR,
                { $gt: ['$plan.trialEndsAt', now] },
                { $lte: ['$plan.trialEndsAt', sevenDaysAhead] },
              ],
            },
          },
        },
        { $project: { name: 1, trialEndsAt: '$plan.trialEndsAt' } },
      ];
    }

    if (seesOps) {
      facetSpec.lowHealth = [
        {
          $match: {
            $expr: {
              $and: [
                { $ne: ['$healthScore', null] }, // also drops the field-missing case
                { $lt: ['$healthScore', 40] },
                { $not: ['$isSuspended'] },
              ],
            },
          },
        },
        { $project: { name: 1, healthScore: 1 } },
        ...byNameCapped,
      ];
      // The order queries scope themselves to these ids so test-store orders stay
      // out of the counts. Ids only — not documents — and it keeps those counts on
      // the { restaurantId, createdAt } index instead of forcing a collection scan.
      facetSpec.ids = [{ $group: { _id: null, ids: { $push: '$_id' } } }];
    }

    // The complaint queue and the audit trail depend on nothing above → same round trip.
    const [facets, escalated, recentActivity] = await Promise.all([
      Restaurant.aggregate([{ $match: testFilter }, { $facet: facetSpec }]).then(
        (rows) => rows[0] || {}
      ),
      seesOps
        ? Complaint.find({ status: 'escalated' })
            .populate('restaurantId', 'name')
            .select('category restaurantId createdAt')
            .sort({ createdAt: -1 })
            .limit(10)
            .lean()
        : [],
      AuditLog.find()
        .sort({ timestamp: -1 })
        .limit(20)
        .select('adminName action targetLabel timestamp category')
        .lean(),
    ]);

    const counts = facets.counts?.[0] || {};
    const activeCount = counts.active || 0;
    const trialCount = counts.trials || 0;
    const suspendedCount = counts.suspended || 0;
    const totalRestaurants = activeCount + trialCount + suspendedCount;
    const newThisMonth = counts.newThisMonth || 0;
    const restaurantIds = facets.ids?.[0]?.ids || [];

    // MRR + revenue by segment (root only)
    let mrr = 0;
    let pendingPayments = 0;
    let revenueBySegment = [];
    if (isRoot) {
      const segments = facets.revenueBySegment || [];
      mrr = segments.reduce((sum, s) => sum + (s.mrr || 0), 0);
      revenueBySegment = segments.map(({ segment, revenue }) => ({ segment, revenue }));
      pendingPayments = counts.overdue || 0;
    }

    // Orders today / yesterday + who has traded this week (root, support)
    let ordersToday = 0;
    let ordersYesterday = 0;
    let recentOrderRestaurants = [];
    if (seesOps) {
      [ordersToday, ordersYesterday, recentOrderRestaurants] = await Promise.all([
        Order.countDocuments({ restaurantId: { $in: restaurantIds }, createdAt: { $gte: todayStart } }),
        Order.countDocuments({
          restaurantId: { $in: restaurantIds },
          createdAt: { $gte: yesterdayStart, $lt: todayStart },
        }),
        Order.distinct('restaurantId', {
          restaurantId: { $in: restaurantIds },
          createdAt: { $gte: sevenDaysAgo },
        }),
      ]);
    }

    // Trials expiring in 7 days
    const expiringTrials = (facets.expiringTrials || []).map((r) => ({
      _id: r._id,
      name: r.name,
      daysLeft: Math.ceil((new Date(r.trialEndsAt) - now) / DAY_MS),
    }));

    // --- Needs attention ---
    // Order matters: the list is sliced to 15, so overdue crowds out inactive, and so
    // on. Each source is capped at the same 15 because none can contribute more.
    const needsAttention = [];

    // Overdue payments (root)
    if (isRoot) {
      for (const r of facets.overdueStores || []) {
        needsAttention.push({ type: 'overdue', name: r.name, _id: r._id });
      }
    }

    // Inactive restaurants (active, but no orders in 7 days — root + support).
    // Bounded to ATTENTION_LIMIT in the DB rather than diffing the full active list here.
    // The explicit sort matters (see byNameCapped): the $nin on _id makes the planner
    // pick an _id IXSCAN, so without it the cap would silently select a different set
    // of stores than the old collection-order scan did.
    if (seesOps) {
      const inactive = await Restaurant.find({
        ...testFilter,
        $expr: ACTIVE_EXPR,
        _id: { $nin: recentOrderRestaurants },
      })
        .select('name')
        .sort({ name: 1 })
        .limit(ATTENTION_LIMIT)
        .lean();
      for (const r of inactive) {
        needsAttention.push({ type: 'inactive', name: r.name, _id: r._id });
      }
    }

    // Escalated complaints (root + support)
    for (const c of escalated) {
      needsAttention.push({
        type: 'escalated_complaint',
        name: c.restaurantId?.name || 'Unknown',
        _id: c.restaurantId?._id,
        category: c.category,
        complaintId: c._id,
      });
    }

    // Low health score (root + support)
    if (seesOps) {
      for (const r of facets.lowHealth || []) {
        needsAttention.push({
          type: 'low_health',
          name: r.name,
          _id: r._id,
          healthScore: r.healthScore,
        });
      }
    }

    // --- Build response based on role ---
    const data = {
      totalRestaurants,
      newThisMonth,
      activeTrials: trialCount,
      expiringTrials: seesTrials ? expiringTrials : [],
      needsAttention: needsAttention.slice(0, ATTENTION_LIMIT),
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
