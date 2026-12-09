/**
 * The one grouping rule for Ops sections — extracted in task-8 out of
 * OpsPage.jsx (where it lived inline since task-4) so the staff-facing
 * "Today" screen and the owner-facing live builder preview (StaffPreview.jsx)
 * can never quietly drift apart. Both now import this module; neither
 * re-implements the rule.
 *
 * THE RULE (task-4 brief):
 *
 * 1. Group by the section's NORMALISED LABEL, never by its key. A category's
 *    `key` is only unique WITHIN one process — two processes that both call a
 *    section "Opening" have DIFFERENT keys but must land in the SAME section
 *    on screen. Grouping by key would render two "Opening" headings side by
 *    side, the exact jumble owner-defined categories exist to prevent.
 *
 * 2. Insertion order IS display order. There is deliberately no `.sort()` —
 *    sections (or, for the preview, tasks within one process) share no
 *    ordinal to sort by across sources, so the first one encountered fixes
 *    where a section sits and everything after just joins it. A `Map`
 *    preserves that for free. Adding a sort here — even one that looks
 *    harmless, like `category.order` — would scramble the section order on
 *    every staff screen this feeds, because `category.order` only exists to
 *    order the Section picker WITHIN one process's own editor; it carries no
 *    meaning once sections from more than one source can share a heading.
 */

/** Trim and case-fold, so "Opening" and "opening " are one section rather
 *  than two. Same rule chainOfferResolver.normalizeName uses for dish names. */
export function normalizeSectionLabel(label) {
  return String(label ?? '').trim().toLowerCase();
}

/**
 * Groups `items` into sections keyed by `getLabel(item)`, normalised.
 *
 * @param {Array<any>} items
 * @param {(item: any) => string} getLabel raw (un-normalised) label for one item
 * @returns {Array<{ key: string, label: string, items: Array<any> }>} one
 *   entry per distinct normalised label, in first-use order. `label` is the
 *   FIRST raw spelling seen for that key — later items sharing the same
 *   normalised key keep their own data but do not change the heading.
 */
export function groupIntoSections(items, getLabel) {
  const byKey = new Map();
  for (const item of items || []) {
    const raw = getLabel(item);
    const key = normalizeSectionLabel(raw);
    if (!byKey.has(key)) byKey.set(key, { key, label: raw, items: [] });
    byKey.get(key).items.push(item);
  }
  return [...byKey.values()];
}
