/**
 * Allergens and nutrition on a dish (flags.allergensNutrition shows them in
 * the customer app).
 *
 * Allergens are stored as KEYS from a fixed list of 14 — the allergens Indian
 * (FSSAI) and EU labelling ask about — so "Dairy", "milk" and "Milk products"
 * all become `milk` and the customer app can show one consistent label. A value
 * outside the list (a CSV import saying "Kiwi") is kept as written rather than
 * dropped: losing an allergen silently is worse than showing an odd one.
 *
 * The labels live in each app (customer-pwa/src/utils/dishInfo.js and
 * client/src/components/menu/dishInfo.js); dishInfo.keys.test.js pins that both
 * name exactly these keys.
 */
export const ALLERGEN_KEYS = Object.freeze([
  'milk', 'egg', 'peanut', 'treenut', 'gluten', 'soy', 'fish',
  'crustacean', 'mollusc', 'sesame', 'mustard', 'celery', 'sulphite', 'lupin',
]);

const SYNONYMS = {
  milk: ['milk', 'dairy', 'lactose', 'milk products'],
  egg: ['egg', 'eggs'],
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts'],
  treenut: ['treenut', 'tree nut', 'tree nuts', 'tree-nut', 'tree-nuts', 'nut', 'nuts', 'cashew', 'almond', 'walnut', 'pistachio', 'hazelnut'],
  gluten: ['gluten', 'wheat', 'barley', 'rye', 'oats', 'maida', 'atta'],
  soy: ['soy', 'soya', 'soybean', 'soybeans'],
  fish: ['fish'],
  crustacean: ['crustacean', 'crustaceans', 'shellfish', 'prawn', 'prawns', 'shrimp', 'shrimps', 'crab', 'crabs', 'lobster', 'lobsters'],
  mollusc: ['mollusc', 'molluscs', 'mollusk', 'mollusks', 'squid', 'oyster', 'oysters', 'mussel', 'mussels', 'clam', 'clams'],
  sesame: ['sesame', 'til'],
  mustard: ['mustard'],
  celery: ['celery'],
  sulphite: ['sulphite', 'sulphites', 'sulfite', 'sulfites', 'sulphur dioxide'],
  lupin: ['lupin', 'lupine'],
};
const LOOKUP = new Map(Object.entries(SYNONYMS).flatMap(([key, words]) => words.map((w) => [w, key])));

/** Array (or comma string) → unique keys, unknown values kept as written. Max 20 × 40 chars. */
export function normalizeAllergens(input) {
  const raw = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : [];
  const out = [];
  const seen = new Set();
  for (const v of raw) {
    const text = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!text) continue;
    const value = LOOKUP.get(text.toLowerCase()) ?? text;
    const dedupe = value.toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push(value);
    if (out.length >= 20) break;
  }
  return out;
}

export const NUTRITION_FIELDS = Object.freeze({
  calories: { label: 'calories', max: 5000 },
  protein: { label: 'protein', max: 1000 },
  carbs: { label: 'carbs', max: 1000 },
  fat: { label: 'fat', max: 1000 },
  sugar: { label: 'sugar', max: 1000 },
  fibre: { label: 'fibre', max: 1000 },
  sodium: { label: 'sodium', max: 50000 },
});

/**
 * `{ servingSize, calories, protein, carbs, fat, sugar, fibre, sodium }` →
 * `{ ok: true, value }` (value null when nothing is filled in) or
 * `{ ok: false, error }`. Numbers ≥ 0, one decimal, capped; '' and null mean
 * "not given".
 */
export function normalizeNutrition(input) {
  if (input === null || input === undefined || input === '') return { ok: true, value: null };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'nutrition must be an object' };
  const value = {};
  const serving = String(input.servingSize ?? '').trim().slice(0, 40);
  if (serving) value.servingSize = serving;
  for (const [field, { label, max }] of Object.entries(NUTRITION_FIELDS)) {
    const v = input[field];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) continue;
    const n = typeof v === 'number' ? v : Number(String(v).trim());
    if (!Number.isFinite(n) || n < 0) return { ok: false, error: `Nutrition: ${label} must be a number of 0 or more` };
    if (n > max) return { ok: false, error: `Nutrition: ${label} looks too high (max ${max})` };
    value[field] = Math.round(n * 10) / 10;
  }
  return { ok: true, value: Object.keys(value).length ? value : null };
}

/** "May contain traces of nuts" — trimmed, ≤ 140 chars, '' → null. */
export function normalizeAllergenNote(input) {
  const s = String(input ?? '').trim().replace(/\s+/g, ' ').slice(0, 140);
  return s || null;
}
