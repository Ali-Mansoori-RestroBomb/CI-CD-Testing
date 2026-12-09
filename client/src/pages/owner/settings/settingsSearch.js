/**
 * filterSettings(categories, query) → [{ category, matchedSections }]
 *
 * Pure filter over the settings category registry.
 *
 * Matching rules:
 *   - Empty/blank query → all categories with all their sections unchanged.
 *   - Match is case-insensitive, substring on `category.label` OR `section.label`.
 *   - When the category label matches → include the category with ALL its sections.
 *   - When only some sections match → include the category with only those sections.
 *   - No match anywhere → return [].
 *
 * @param {Array<{id:string,label:string,sections:Array<{id:string,label:string}>}>} categories
 * @param {string} query
 * @returns {Array<{category:object,matchedSections:Array<object>}>}
 */
export function filterSettings(categories, query) {
  if (!query || !query.trim()) {
    return categories.map((category) => ({
      category,
      matchedSections: category.sections,
    }));
  }

  const q = query.trim().toLowerCase();
  const results = [];

  for (const category of categories) {
    const categoryMatches = category.label.toLowerCase().includes(q);

    if (categoryMatches) {
      // Category label hit → include with all sections
      results.push({ category, matchedSections: category.sections });
    } else {
      // Check individual sections
      const matchedSections = category.sections.filter((section) =>
        section.label.toLowerCase().includes(q),
      );
      if (matchedSections.length > 0) {
        results.push({ category, matchedSections });
      }
    }
  }

  return results;
}
