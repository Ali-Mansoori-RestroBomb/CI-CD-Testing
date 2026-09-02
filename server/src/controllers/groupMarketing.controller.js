import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import MarketingReview from '../models/MarketingReview.js';
import MarketingScan from '../models/MarketingScan.js';
import CateringLead from '../models/CateringLead.js';

/**
 * Chain-wide marketing, read-only.
 *
 * ── Why one $in query and not forEachBranch ────────────────────────────────
 * The chain REPORTS fan out because they invoke runSalesReport, a per-branch
 * computation. A review feed is not a computation — it is rows in a collection
 * that already indexes restaurantId.
 *
 * Fanning out also cannot paginate: 50 rows from each of three branches merged
 * is 150 rows to sort and slice, and page 2 of a merge is not the merge of
 * page 2s. One $in sorts and pages the real chain feed in a single round trip.
 */

/** This chain's branch ids, and their names, in one read. */
async function chainBranches(groupId) {
  const group = await RestaurantGroup.findById(groupId).select('branches').lean();
  if (!group) return { ids: [], nameOf: {} };
  const ids = (group.branches || []).map((b) => b.restaurantId);
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name').lean();
  return { ids, nameOf: Object.fromEntries(restos.map((r) => [String(r._id), r.name])) };
}

/** Page size, clamped. A caller asking for 10,000 rows gets 200. */
function paging(query) {
  const limit = Math.min(Math.max(Number(query?.limit) || 50, 1), 200);
  const skip = Math.max(Number(query?.skip) || 0, 0);
  return { limit, skip };
}

export async function listChainReviews(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    // An empty branch list must return nothing. Without this guard an empty
    // $in is still a valid query — it just matches nothing today, and would
    // become a whole-collection read the moment somebody "optimised" the
    // filter away. Being explicit costs one line.
    if (!ids.length) return res.json({ reviews: [], total: 0 });

    const { limit, skip } = paging(req.query);
    const filter = { restaurantId: { $in: ids } };
    const [rows, total] = await Promise.all([
      MarketingReview.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      MarketingReview.countDocuments(filter),
    ]);

    res.json({
      total,
      reviews: rows.map((r) => ({ ...r, branchName: nameOf[String(r.restaurantId)] || 'Unknown branch' })),
    });
  } catch (err) { next(err); }
}

export async function listChainLeads(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    if (!ids.length) return res.json({ leads: [], total: 0 });

    const { limit, skip } = paging(req.query);
    const filter = { restaurantId: { $in: ids } };
    const [rows, total] = await Promise.all([
      CateringLead.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CateringLead.countDocuments(filter),
    ]);

    res.json({
      total,
      leads: rows.map((l) => ({ ...l, branchName: nameOf[String(l.restaurantId)] || 'Unknown branch' })),
    });
  } catch (err) { next(err); }
}

/**
 * Chain totals with a per-branch breakdown, in one $group each.
 *
 * The breakdown is what makes a low number actionable: "12 reviews" says
 * little, "Andheri 9, Bandra 3, Powai 0" says where to look.
 */
export async function getChainMarketingStats(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    if (!ids.length) return res.json({ reviews: { total: 0, byBranch: [] }, scans: { total: 0, byBranch: [] } });

    const group = (Model) =>
      Model.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $group: { _id: '$restaurantId', n: { $sum: 1 } } },
      ]);

    const [reviewRows, scanRows] = await Promise.all([group(MarketingReview), group(MarketingScan)]);

    const shape = (rows) => ({
      total: rows.reduce((s, r) => s + r.n, 0),
      // Every branch appears, including the ones with zero — a branch missing
      // from a breakdown reads as "fine", and zero is exactly the branch that
      // needs attention.
      byBranch: ids.map((id) => ({
        restaurantId: String(id),
        name: nameOf[String(id)] || 'Unknown branch',
        count: rows.find((r) => String(r._id) === String(id))?.n || 0,
      })),
    });

    res.json({ reviews: shape(reviewRows), scans: shape(scanRows) });
  } catch (err) { next(err); }
}

/**
 * Which branches are actually wired up.
 *
 * A branch whose Google account is not linked shows zero reviews — identical
 * to a branch nobody has reviewed. This endpoint is what makes those two
 * states tell apart, which is the whole reason the per-branch areas are not
 * simply hidden from the chain surface.
 */
export async function getBranchMarketingStatus(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user.groupId).select('branches').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = (group.branches || []).map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name settings.marketing').lean();

    const byId = new Map(restos.map((r) => [String(r._id), r]));
    res.json({
      branches: (group.branches || []).map((link) => {
        const r = byId.get(String(link.restaurantId));
        // Verified path: settings.marketing.googleBusiness, with an explicit
        // `connected` boolean plus accountName / locationName ("accounts/123",
        // "locations/456"). Read the flag the integration actually maintains —
        // inferring it from an id field that does not exist would report every
        // branch as disconnected, which is worse than having no status board.
        const g = r?.settings?.marketing?.googleBusiness;
        return {
          restaurantId: String(link.restaurantId),
          name: r?.name || 'Unknown branch',
          access: link.access,
          googleConnected: Boolean(g?.connected),
          locationTitle: g?.locationTitle || '',
          connectedAt: g?.connectedAt || null,
          kitConfigured: Boolean(r?.settings?.marketing),
        };
      }),
    });
  } catch (err) { next(err); }
}
