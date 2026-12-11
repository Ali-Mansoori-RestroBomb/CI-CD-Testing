/** Mood options for "What's your vibe?" (plan-gated on server) */
export const MOOD_OPTIONS = [
  { value: 'celebratory', label: 'Celebratory' },
  { value: 'light_easy', label: 'Light & Easy' },
  { value: 'adventurous', label: 'Adventurous' },
  { value: 'comfort_food', label: 'Comfort Food' },
  { value: 'healthy', label: 'Healthy' },
  { value: 'quick_bite', label: 'Quick Bite' },
];
//Clean this comment
/** Complaint categories for "Report a problem" */
export const COMPLAINT_CATEGORIES = [
  { value: 'wrong_item_delivered', label: 'Wrong item delivered' },
  { value: 'food_cold_stale', label: 'Food cold or stale' },
  { value: 'foreign_object', label: 'Foreign object in food' },
  { value: 'damaged_packaging', label: 'Damaged packaging' },
  { value: 'order_took_too_long', label: 'Order took too long' },
  { value: 'rider_late', label: 'Rider was late' },
  { value: 'rider_rude', label: 'Rider was rude' },
  { value: 'wrong_charge', label: 'Wrong charge' },
  { value: 'never_arrived', label: 'Order never arrived' },
  { value: 'other', label: 'Other' },
];

export const SPICE_LABELS = { mild: 'Mild', medium: 'Medium', hot: 'Hot' };

/** Virtual category keys used in menu UI */
export const RECOMMENDED_CATEGORY = '__Recommended__';
export const ALL_CATEGORY = '__All__';

/**
 * Cafe-optimized category order: Specials → Hot Coffee → Cold Coffee → Tea → Cold Drinks → Breakfast → Pastries → Sandwiches → Combos → rest.
 * Keys are lowercased for matching; unknown categories get priority 50 (sort after known).
 */
export const CAFE_CATEGORY_PRIORITY = {
  "today's picks": 0, "today's pick": 0, specials: 0, special: 0,
  'hot coffee': 1, 'hot coffees': 1, coffee: 1, espresso: 1, 'filter coffee': 1,
  'cold coffee': 2, 'cold coffees': 2, 'iced coffee': 2,
  tea: 3, teas: 3, 'chai': 3, 'green tea': 3, 'masala chai': 3,
  'cold drinks': 4, 'cold drink': 4, beverages: 4, drinks: 4, 'cold beverages': 4, mocktails: 4, shakes: 4, juice: 4, juices: 4,
  breakfast: 5, 'all day breakfast': 5, 'breakfast & all day': 5,
  pastries: 6, pastry: 6, desserts: 6, dessert: 6, cakes: 6, bakery: 6,
  sandwiches: 7, sandwich: 7, wraps: 7, 'sandwiches & wraps': 7,
  combos: 8, combo: 8, 'meals': 8, 'quick bites': 8,
  snacks: 9, 'sides': 9, 'sides & add-ons': 10,
};
/** Short display labels for cafe category tabs (optional) */
export const CAFE_CATEGORY_DISPLAY_LABELS = {
  "today's picks": "Picks", specials: "Picks", "hot coffee": "Coffee", "hot coffees": "Coffee",
  "cold coffee": "Cold", "cold coffees": "Cold", "iced coffee": "Cold",
  tea: "Tea", teas: "Tea", "cold drinks": "Drinks", beverages: "Drinks", drinks: "Drinks",
  breakfast: "Breakfast", pastries: "Pastries", desserts: "Desserts", sandwiches: "Food", combos: "Combos", snacks: "Snacks",
};

/** Priority for cafe category sort; 50 = unknown (sort last). */
export function getCafeCategoryPriority(cat) {
  if (!cat || typeof cat !== 'string') return 50;
  const lower = cat.trim().toLowerCase();
  if (CAFE_CATEGORY_PRIORITY[lower] !== undefined) return CAFE_CATEGORY_PRIORITY[lower];
  for (const [key, priority] of Object.entries(CAFE_CATEGORY_PRIORITY)) {
    if (lower.includes(key) || key.includes(lower)) return priority;
  }
  return 50;
}

/** Display label for cafe tab; falls back to category name. */
export function getCafeCategoryDisplayLabel(cat) {
  if (!cat || typeof cat !== 'string') return cat;
  const lower = cat.trim().toLowerCase();
  if (CAFE_CATEGORY_DISPLAY_LABELS[lower]) return CAFE_CATEGORY_DISPLAY_LABELS[lower];
  for (const [key, label] of Object.entries(CAFE_CATEGORY_DISPLAY_LABELS)) {
    if (lower.includes(key) || key.includes(lower)) return label;
  }
  return cat;
}
