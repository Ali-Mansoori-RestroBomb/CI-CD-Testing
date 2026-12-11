/**
 * Resolve chain-wide offers onto one branch's own menu.
 *
 * MenuItem ids are scoped to a restaurant — branch A's Masala Chai has a
 * different _id from branch B's, and there is no shared catalog key. So a chain
 * offer travels as NAMES, and each branch resolves them against its own menu.
 *
 * Pure by design: no database, no Mongoose. The caller supplies the branch's
 * items, which keeps every matching rule testable with plain objects.
 */

/** Trim, collapse internal whitespace runs, lowercase. Nothing fuzzier. */
export function normalizeName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Which of `names` this branch carries.
 *
 * A name matching two dishes is AMBIGUOUS, not a coin flip: picking one would
 * discount the wrong item and nobody would ever know.
 */
export function resolveItemNames(names, branchItems) {
  const byNorm = new Map();
  for (const it of branchItems || []) {
    const k = normalizeName(it.name);
    if (!byNorm.has(k)) byNorm.set(k, []);
    byNorm.get(k).push(it);
  }

  const matched = [], missing = [], ambiguous = [];
  for (const name of names || []) {
    const hits = byNorm.get(normalizeName(name)) || [];
    if (hits.length === 1) matched.push({ name, itemId: hits[0]._id, price: hits[0].price });
    else if (hits.length > 1) ambiguous.push(name);
    else missing.push(name);
  }
  return { matched, missing, ambiguous };
}

/** Fields that mean the same thing in every branch and are copied as-is. */
function scalarBody(spec) {
  return {
    label: spec.label,
    type: spec.type,
    code: spec.code,
    startAt: spec.startAt,
    endAt: spec.endAt,
    minOrderAmount: spec.minOrderAmount,
    maxUses: spec.maxUses,
    dailyWindow: spec.dailyWindow,
    days: spec.days,
  };
}

/**
 * One branch's offer body, or a reason to skip the branch.
 *
 * Note what is NOT read off `spec`: itemIds, comboItems[].itemId,
 * priceOverrides[].itemId. Ids never cross a branch boundary — every id in the
 * returned body came from `branchItems`. That is the invariant the old
 * "item-scoped offers must be created inside a branch" block was protecting,
 * and building the body field by field is what makes it unrepresentable rather
 * than merely checked.
 */
export function resolveOfferForBranch(spec, branchItems) {
  const body = scalarBody(spec);

  if (spec.type === 'combo') {
    const names = (spec.comboItems || []).map((c) => c.name);
    const r = resolveItemNames(names, branchItems);
    const unresolved = [...r.missing, ...r.ambiguous];
    // All or nothing: a two-item combo missing one item is not a cheaper
    // combo, it is a different product. createOfferForRestaurant would refuse
    // it anyway — it requires 2–6 items — so publishing partially is not even
    // available.
    if (unresolved.length) {
      return { body: null, skip: { reason: 'combo-incomplete', missing: unresolved },
        matchedCount: r.matched.length, requestedCount: names.length, missing: unresolved };
    }
    const byName = new Map(r.matched.map((m) => [normalizeName(m.name), m]));
    body.comboItems = (spec.comboItems || []).map((c) => ({
      itemId: byName.get(normalizeName(c.name)).itemId,
      qty: Math.max(1, parseInt(c.qty, 10) || 1),
    }));
    body.comboPrice = spec.comboPrice;
    return { body, skip: null, matchedCount: r.matched.length, requestedCount: names.length, missing: [] };
  }

  if (spec.type === 'price_override') {
    const entries = spec.priceOverrides || [];
    const r = resolveItemNames(entries.map((e) => e.name), branchItems);
    const unresolved = [...r.missing, ...r.ambiguous];
    if (!r.matched.length) {
      return { body: null, skip: { reason: 'no-items-matched', missing: unresolved },
        matchedCount: 0, requestedCount: entries.length, missing: unresolved };
    }
    const priceByName = new Map(entries.map((e) => [normalizeName(e.name), e.newPrice]));
    body.priceOverrides = r.matched.map((m) => ({
      itemId: m.itemId,
      newPrice: Number(priceByName.get(normalizeName(m.name))),
    }));
    return { body, skip: null, matchedCount: r.matched.length, requestedCount: entries.length, missing: unresolved };
  }

  // percentage / fixed — chain-wide unless the caller scoped it to dishes.
  body.value = spec.value;
  const names = spec.itemNames || [];
  if (!names.length) {
    return { body, skip: null, matchedCount: 0, requestedCount: 0, missing: [] };
  }
  const r = resolveItemNames(names, branchItems);
  const unresolved = [...r.missing, ...r.ambiguous];
  // Nothing matched: publishing would drop itemIds and silently widen a
  // two-dish discount into a chain-wide one.
  if (!r.matched.length) {
    return { body: null, skip: { reason: 'no-items-matched', missing: unresolved },
      matchedCount: 0, requestedCount: names.length, missing: unresolved };
  }
  body.itemIds = r.matched.map((m) => m.itemId);
  return { body, skip: null, matchedCount: r.matched.length, requestedCount: names.length, missing: unresolved };
}
