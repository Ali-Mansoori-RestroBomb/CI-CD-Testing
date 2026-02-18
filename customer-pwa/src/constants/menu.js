/** Mood options for "What's your vibe?" (plan-gated on server) */
export const MOOD_OPTIONS = [
  { value: 'celebratory', label: 'Celebratory' },
  { value: 'light_easy', label: 'Light & Easy' },
  { value: 'adventurous', label: 'Adventurous' },
  { value: 'comfort_food', label: 'Comfort Food' },
  { value: 'healthy', label: 'Healthy' },
  { value: 'quick_bite', label: 'Quick Bite' },
];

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
