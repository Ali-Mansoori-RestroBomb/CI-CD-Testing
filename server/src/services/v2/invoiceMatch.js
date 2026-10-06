import { normaliseAlias } from '../../models/v2/SupplierItem.js';

/**
 * Bill line → ingredient (spec §7 step 5; deviation: containment, not token-set
 * ratio — see the plan). Pure. Exact learned alias first; then how much of an
 * ingredient's name the bill line contains. A person confirms anything short of
 * an unambiguous match, and confirming teaches the alias for next time.
 */

const FILLER = new Set(['fresh', 'pack', 'of', 'the', 'and', 'with', 'premium', 'loose', 'grade', 'quality', 'pouch',
  'packet', 'pkt', 'bag', 'box', 'tin', 'jar', 'bottle', 'x', 'pc', 'pcs', 'nos', 'kg', 'g', 'gm', 'l', 'ltr', 'ml']);

function singular(w) {
  if (w.length > 4 && w.endsWith('oes')) return w.slice(0, -2);   // tomatoes → tomato
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function nameTokens(s) {
  const words = String(s ?? '').toLowerCase()
    .replace(/(\d)([a-z])/g, '$1 $2')          // 5kg → 5 kg
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !/\d/.test(w) && !FILLER.has(w))
    .map(singular);
  return [...new Set(words)];
}

const NONE = { status: 'unmatched', ingredientId: null, supplierItemId: null, confidence: null, by: null };

export function matchLine(description, { aliases = [], ingredients = [] } = {}) {
  const alias = normaliseAlias(description);
  if (alias) {
    const hit = aliases.find((a) => a.alias === alias);
    if (hit) return { status: 'matched', ingredientId: String(hit.ingredientId), supplierItemId: hit.supplierItemId ? String(hit.supplierItemId) : null, confidence: 1, by: 'alias' };
  }
  const desc = new Set(nameTokens(description));
  if (!desc.size) return NONE;

  const scored = ingredients.map((ing) => {
    const t = nameTokens(ing.name);
    const found = t.filter((w) => desc.has(w)).length;
    return { id: String(ing._id), size: t.length, score: t.length ? found / t.length : 0 };
  }).filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || b.size - a.size);

  const best = scored[0];
  if (!best) return NONE;
  const tied = scored.length > 1 && scored[1].score === best.score && scored[1].size === best.size;
  if (best.score === 1 && !tied && (best.size >= 2 || desc.size === best.size)) {
    return { status: 'matched', ingredientId: best.id, supplierItemId: null, confidence: 1, by: 'name' };
  }
  if (best.score === 1) return { status: 'suggested', ingredientId: best.id, supplierItemId: null, confidence: 0.9, by: 'name' };
  if (best.score >= 0.5) return { status: 'suggested', ingredientId: best.id, supplierItemId: null, confidence: Math.round(best.score * 100) / 100, by: 'name' };
  return NONE;
}
