/**
 * Suggests the best stock ingredient for a name (a menu item or an add-on label).
 *
 * Ranking (normalized = lowercase, strip punctuation, collapse spaces):
 *   1. Exact normalized name equality            → confidence 'exact'
 *   2. Token-subset (one name's words ⊆ the other) or substring containment → 'partial'
 * Returns the single best match, or null when there is no match OR the best rank is
 * ambiguous (2+ ingredients tie) — the owner then picks manually.
 */
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tokenize = (s) => new Set(norm(s).split(' ').filter(Boolean));
const isSubset = (a, b) => [...a].every((t) => b.has(t)); // a ⊆ b

export function stockLinkMatch(name, ingredients = []) {
  const mn = norm(name);
  if (!mn) return null;
  const mt = tokenize(name);

  const exact = ingredients.filter((i) => norm(i.name) === mn);
  if (exact.length === 1) return { ingredientId: exact[0]._id, confidence: 'exact' };
  if (exact.length > 1) return null; // ambiguous → owner picks

  const partial = ingredients.filter((i) => {
    const it = tokenize(i.name);
    const inm = norm(i.name);
    return isSubset(mt, it) || isSubset(it, mt) || inm.includes(mn) || mn.includes(inm);
  });
  if (partial.length === 1) return { ingredientId: partial[0]._id, confidence: 'partial' };
  return null; // none or ambiguous
}
