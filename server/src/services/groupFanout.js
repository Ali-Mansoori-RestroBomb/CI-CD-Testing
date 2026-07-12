import Restaurant from '../models/Restaurant.js';

/**
 * Fan a fn over a group's member branches, concurrently.
 * Reads: every branch runs; a throw becomes { error }. Writes (opts.writesOnly):
 * view-only branches are skipped (never written) and reported as { skipped: 'view-only' }.
 */
export async function forEachBranch(group, fn, opts = {}) {
  const links = group.branches || [];
  const ids = links.map((l) => l.restaurantId);
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city settings gstin').lean();
  const byId = new Map(restos.map((r) => [String(r._id), r]));

  return Promise.all(links.map(async (link) => {
    const r = byId.get(String(link.restaurantId));
    const base = { restaurantId: String(link.restaurantId), name: r?.name || 'Unknown', city: r?.city ?? null, access: link.access, gstin: r?.gstin ?? null };
    if (!r) return { ...base, error: 'branch not found' };
    if (opts.writesOnly && link.access === 'view') return { ...base, skipped: 'view-only' };
    try {
      const value = await fn(r, link);
      return { ...base, value };
    } catch (err) {
      return { ...base, error: err?.message || String(err) };
    }
  }));
}
