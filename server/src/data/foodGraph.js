// Indian food taxonomy — static data, zero DB/API cost.
// Used by foodGraph.service.js for Day-1 upsell pairings when co-occurrence data is unavailable.

// Item name keywords → categoryType
export const CATEGORY_TYPES = {
  hot_beverage: [
    'chai', 'tea', 'coffee', 'cappuccino', 'latte', 'espresso', 'kadha',
    'masala chai', 'hot chocolate', 'mocha', 'americano', 'cortado', 'macchiato',
  ],
  cold_beverage: [
    'cold coffee', 'milkshake', 'lassi', 'nimbu pani', 'lemonade',
    'cold drink', 'juice', 'smoothie', 'iced tea', 'soda', 'mocktail',
    'chaas', 'buttermilk', 'frappe', 'shake',
  ],
  bakery: [
    'croissant', 'sandwich', 'toast', 'waffle', 'pancake', 'muffin',
    'cookie', 'pastry', 'cake', 'brownie', 'bread', 'bun', 'quiche',
  ],
  fried_snack: [
    'samosa', 'kachori', 'vada', 'pakora', 'bhajia', 'bonda',
    'aloo tikki', 'spring roll', 'puff', 'cutlet',
  ],
  street_food_main: [
    'vada pav', 'pav bhaji', 'bhel', 'sev puri', 'pani puri',
    'dabeli', 'misal pav', 'chole bhature',
  ],
  burger_sandwich: [
    'burger', 'wrap', 'roll', 'sub', 'hotdog',
    'grilled sandwich', 'club sandwich',
  ],
  qsr_sides: [
    'fries', 'wedges', 'onion rings', 'garlic bread',
    'nuggets', 'coleslaw', 'hash brown',
  ],
  pizza: ['pizza'],
  south_indian: [
    'idli', 'dosa', 'uttapam', 'upma',
    'pongal', 'appam', 'uthappam',
  ],
  filter_coffee_category: ['filter coffee', 'south indian coffee', 'degree coffee'],
  rice_main: ['biryani', 'pulao', 'fried rice', 'khichdi'],
  north_indian_main: [
    'dal', 'paneer', 'butter chicken', 'tikka masala',
    'korma', 'rogan josh', 'sabzi', 'curry', 'palak', 'makhani',
  ],
  bread_side: ['naan', 'roti', 'paratha', 'puri', 'kulcha', 'chapati', 'bhatura'],
  raita_accompaniment: ['raita', 'salan', 'chutney', 'pickle', 'papad'],
  dessert: [
    'ice cream', 'gulab jamun', 'kheer', 'brownie dessert', 'cheesecake',
    'halwa', 'rasmalai', 'kulfi', 'rabdi', 'payasam', 'phirni', 'pastry slice',
  ],
  soup_starter: ['soup', 'salad', 'starter', 'appetizer'],
};

// item.category field keyword → categoryType
export const CATEGORY_NAME_MAP = {
  coffee: 'hot_beverage',
  chai: 'hot_beverage',
  tea: 'hot_beverage',
  beverage: 'cold_beverage',
  beverages: 'cold_beverage',
  drinks: 'cold_beverage',
  milkshake: 'cold_beverage',
  lassi: 'cold_beverage',
  juice: 'cold_beverage',
  smoothie: 'cold_beverage',
  bakery: 'bakery',
  breads: 'bakery',
  bakes: 'bakery',
  snacks: 'fried_snack',
  starters: 'fried_snack',
  appetizers: 'fried_snack',
  'street food': 'street_food_main',
  burgers: 'burger_sandwich',
  wraps: 'burger_sandwich',
  rolls: 'burger_sandwich',
  pizza: 'pizza',
  sides: 'qsr_sides',
  'south indian': 'south_indian',
  biryani: 'rice_main',
  rice: 'rice_main',
  'main course': 'north_indian_main',
  mains: 'north_indian_main',
  curries: 'north_indian_main',
  desserts: 'dessert',
  sweets: 'dessert',
  soups: 'soup_starter',
  salads: 'soup_starter',
};

// categoryType → partner categoryTypes (priority order)
export const UNIVERSAL_PAIRINGS = {
  hot_beverage: ['bakery', 'fried_snack', 'dessert'],
  cold_beverage: ['burger_sandwich', 'fried_snack', 'pizza', 'street_food_main'],
  bakery: ['hot_beverage', 'cold_beverage'],
  fried_snack: ['hot_beverage', 'cold_beverage', 'raita_accompaniment'],
  street_food_main: ['cold_beverage', 'fried_snack'],
  burger_sandwich: ['qsr_sides', 'cold_beverage', 'dessert'],
  qsr_sides: ['burger_sandwich', 'cold_beverage'],
  pizza: ['cold_beverage', 'qsr_sides', 'dessert'],
  south_indian: ['filter_coffee_category', 'cold_beverage', 'raita_accompaniment'],
  filter_coffee_category: ['south_indian', 'fried_snack', 'bakery'],
  rice_main: ['raita_accompaniment', 'cold_beverage', 'bread_side'],
  north_indian_main: ['bread_side', 'rice_main', 'raita_accompaniment', 'cold_beverage'],
  bread_side: ['north_indian_main', 'rice_main'],
  raita_accompaniment: ['rice_main', 'north_indian_main'],
  dessert: ['hot_beverage', 'cold_beverage'],
  soup_starter: ['north_indian_main', 'rice_main', 'cold_beverage'],
};

// Segment-specific overrides (higher priority than UNIVERSAL_PAIRINGS)
export const SEGMENT_PAIRING_WEIGHTS = {
  cafe: {
    hot_beverage: ['bakery', 'fried_snack', 'dessert'],
    cold_beverage: ['bakery', 'fried_snack', 'dessert'],
    bakery: ['hot_beverage', 'cold_beverage'],
    dessert: ['hot_beverage', 'cold_beverage'],
  },
  qsr: {
    burger_sandwich: ['qsr_sides', 'cold_beverage', 'dessert'],
    qsr_sides: ['burger_sandwich', 'cold_beverage'],
    cold_beverage: ['burger_sandwich', 'pizza', 'qsr_sides'],
    pizza: ['cold_beverage', 'qsr_sides'],
  },
};
