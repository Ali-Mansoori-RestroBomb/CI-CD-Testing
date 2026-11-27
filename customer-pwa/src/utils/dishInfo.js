/**
 * Labels for dish allergens and nutrition (flags.allergensNutrition).
 *
 * ONE COPY PER APP, KEPT IDENTICAL: this file and
 * client/src/components/menu/dishInfo.js. The keys are the server's
 * (server/src/utils/dishInfo.js ALLERGEN_KEYS / NUTRITION_FIELDS) and
 * server/src/utils/dishInfo.keys.test.js fails if the three drift.
 */
export const ALLERGEN_LABELS = {
  milk: 'Milk',
  egg: 'Egg',
  peanut: 'Peanut',
  treenut: 'Tree nuts',
  gluten: 'Gluten',
  soy: 'Soy',
  fish: 'Fish',
  crustacean: 'Shellfish',
  mollusc: 'Molluscs',
  sesame: 'Sesame',
  mustard: 'Mustard',
  celery: 'Celery',
  sulphite: 'Sulphites',
  lupin: 'Lupin',
};

export const NUTRITION_ROWS = [
  { key: 'calories', label: 'Energy', unit: 'kcal' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carbs', label: 'Carbs', unit: 'g' },
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'sugar', label: 'Sugar', unit: 'g' },
  { key: 'fibre', label: 'Fibre', unit: 'g' },
  { key: 'sodium', label: 'Sodium', unit: 'mg' },
];

/** A stored allergen (a key, or something outside the list kept as written) → its label. */
export function allergenLabel(value) {
  return ALLERGEN_LABELS[value] || String(value || '');
}

/** True when the dish has anything to show. */
export function hasDishInfo(item) {
  const n = item?.nutrition;
  return (Array.isArray(item?.allergens) && item.allergens.length > 0)
    || Boolean(item?.allergenNote)
    || Boolean(n && NUTRITION_ROWS.some((r) => typeof n[r.key] === 'number'));
}

/** "Contains milk, egg" — one short line for a menu card, or '' when none. */
export function containsLine(allergens) {
  const list = (Array.isArray(allergens) ? allergens : []).map(allergenLabel).filter(Boolean);
  if (!list.length) return '';
  return `Contains ${list.map((l) => l.toLowerCase()).join(', ')}`;
}
