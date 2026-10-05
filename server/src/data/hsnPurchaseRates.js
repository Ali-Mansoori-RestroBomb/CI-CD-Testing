/**
 * GST rates for goods a restaurant commonly BUYS (spec 2026-10-05 §4, §5.2).
 *
 * Data, not law. Rates follow the CBIC goods rate schedule as rationalised from
 * 22-Sep-2025. They are DEFAULTS only: the rate printed on a supplier's bill
 * always wins, and the owner can override per ingredient. `ownerReviewed`
 * stays false until the owner has checked every row against the current CBIC
 * schedule (plan Phase 1, Task 7 Step 7). Defaults are gated in code by
 * gstDefaultsEnabled() (services/v2/gstDefaults.js): while this is false, no
 * outlet gets a default unless HSN_DEFAULTS_ENABLED=true (staging only).
 *
 * Several goods are taxed differently loose vs pre-packaged-and-labelled; the
 * row's default is the common restaurant case and `note` says when it differs.
 * Keywords are lowercase whole words/phrases matched against the item name.
 * Optional `excludeIf` (lowercase whole words): a row is not offered when the
 * name contains any of them ("baking soda" is not a soft drink). Separately,
 * gstDefaults.js never offers a 0% row for a name with a processed-goods word
 * (paste, frozen, powder…) — fresh-produce exemptions do not cover those.
 */
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

export const HSN_TABLE_META = {
  source: 'CBIC GST rate schedule for goods (as rationalised from 22-Sep-2025)',
  compiledAt: '2026-10-05',
  ownerReviewed: false,
};

export const HSN_PURCHASE_RATES = [
  // Vegetables and fruit (fresh / chilled)
  { hsn: '0701', description: 'Potatoes, fresh', ratePercent: 0, keywords: ['potato', 'potatoes', 'aloo'], note: '' },
  { hsn: '0702', description: 'Tomatoes, fresh', ratePercent: 0, keywords: ['tomato', 'tomatoes', 'tamatar'], note: '' },
  { hsn: '0703', description: 'Onions, garlic, leeks, fresh', ratePercent: 0, keywords: ['onion', 'onions', 'pyaz', 'garlic', 'lahsun', 'spring onion'], note: '' },
  { hsn: '0704', description: 'Cabbage, cauliflower, broccoli, fresh', ratePercent: 0, keywords: ['cabbage', 'cauliflower', 'gobhi', 'broccoli'], note: '' },
  { hsn: '0706', description: 'Carrots, radish, beetroot, fresh', ratePercent: 0, keywords: ['carrot', 'carrots', 'gajar', 'radish', 'mooli', 'beetroot'], note: '' },
  { hsn: '0707', description: 'Cucumbers, fresh', ratePercent: 0, keywords: ['cucumber', 'kheera'], note: '' },
  { hsn: '0709', description: 'Other vegetables, fresh (incl. leafy, chillies, capsicum, mushrooms)', ratePercent: 0, keywords: ['capsicum', 'green chilli', 'chilli', 'coriander', 'dhaniya', 'mint', 'pudina', 'spinach', 'palak', 'lettuce', 'mushroom', 'mushrooms', 'ginger', 'adrak', 'lemon', 'nimbu', 'curry leaves', 'beans', 'peas', 'brinjal', 'okra', 'bhindi'], note: 'Frozen or dried vegetables are taxed differently.' },
  { hsn: '0803', description: 'Bananas, fresh', ratePercent: 0, keywords: ['banana', 'bananas', 'kela'], note: '' },
  { hsn: '0810', description: 'Other fruit, fresh', ratePercent: 0, keywords: ['apple', 'mango', 'papaya', 'pineapple', 'watermelon', 'pomegranate', 'grapes', 'strawberry'], note: 'Dried fruit and nuts are taxed differently.' },
  // Dairy and eggs
  { hsn: '0401', description: 'Milk, fresh or UHT, not concentrated', ratePercent: 0, keywords: ['milk', 'doodh', 'toned milk', 'full cream milk'], excludeIf: ['coconut', 'soya', 'soy', 'almond', 'oat'], note: 'Condensed or powdered milk is taxed differently.' },
  { hsn: '0402', description: 'Milk powder, condensed milk', ratePercent: 5, keywords: ['milk powder', 'skimmed milk powder', 'condensed milk', 'milkmaid'], note: '' },
  { hsn: '0403', description: 'Curd, dahi, lassi, buttermilk', ratePercent: 5, keywords: ['curd', 'dahi', 'lassi', 'butter milk', 'buttermilk', 'chaas', 'yogurt', 'yoghurt'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '0405', description: 'Butter, ghee', ratePercent: 5, keywords: ['butter', 'ghee'], note: '' },
  { hsn: '0406', description: 'Paneer, chena', ratePercent: 0, keywords: ['paneer', 'chena', 'cottage cheese'], note: '' },
  { hsn: '0406', description: 'Cheese', ratePercent: 5, keywords: ['cheese', 'mozzarella', 'cheddar', 'cheese slice'], note: '' },
  { hsn: '0407', description: 'Eggs, in shell', ratePercent: 0, keywords: ['egg', 'eggs', 'anda'], note: '' },
  // Meat and fish (fresh / chilled)
  { hsn: '0207', description: 'Poultry meat, fresh or chilled', ratePercent: 0, keywords: ['chicken', 'murgh'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  { hsn: '0204', description: 'Mutton / goat meat, fresh or chilled', ratePercent: 0, keywords: ['mutton', 'goat meat', 'lamb'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  { hsn: '0302', description: 'Fish, fresh or chilled', ratePercent: 0, keywords: ['fish', 'pomfret', 'surmai', 'rohu'], note: 'Frozen, pre-packaged and labelled is 5%.' },
  // Grains, pulses, flour
  { hsn: '1006', description: 'Rice', ratePercent: 5, keywords: ['rice', 'basmati', 'chawal'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '1101', description: 'Wheat flour (atta), maida', ratePercent: 5, keywords: ['atta', 'wheat flour', 'maida', 'flour'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '0713', description: 'Pulses (dal), dried', ratePercent: 5, keywords: ['dal', 'daal', 'chana', 'rajma', 'moong', 'masoor', 'urad', 'toor', 'arhar'], note: 'Loose (not pre-packaged) is 0%.' },
  { hsn: '1905', description: 'Bread, pav, buns, pizza base', ratePercent: 0, keywords: ['bread', 'pav', 'bun', 'buns', 'pizza base'], note: 'Cakes, biscuits and pastry are taxed differently.' },
  { hsn: '1902', description: 'Pasta, noodles', ratePercent: 5, keywords: ['pasta', 'noodles', 'spaghetti', 'penne', 'macaroni'], note: '' },
  // Oils, sugar, salt, beverages base
  { hsn: '1512', description: 'Edible vegetable oils', ratePercent: 5, keywords: ['oil', 'refined oil', 'sunflower oil', 'mustard oil', 'groundnut oil', 'olive oil', 'palm oil'], note: '' },
  { hsn: '1701', description: 'Sugar', ratePercent: 5, keywords: ['sugar', 'cheeni'], note: '' },
  { hsn: '2501', description: 'Salt', ratePercent: 0, keywords: ['salt', 'namak'], note: '' },
  { hsn: '0902', description: 'Tea', ratePercent: 5, keywords: ['tea', 'chai patti', 'tea leaves'], excludeIf: ['cup', 'cups'], note: '' },
  { hsn: '0901', description: 'Coffee, beans or ground', ratePercent: 5, keywords: ['coffee', 'coffee beans'], note: '' },
  { hsn: '0910', description: 'Spices (turmeric, dried chilli, cumin, pepper, masalas)', ratePercent: 5, keywords: ['turmeric', 'haldi', 'jeera', 'cumin', 'pepper', 'masala', 'garam masala', 'red chilli powder', 'coriander powder'], note: 'Fresh ginger, garlic and green chilli are vegetables (0%).' },
  { hsn: '2103', description: 'Sauces, ketchup, mayonnaise', ratePercent: 5, keywords: ['sauce', 'tomato sauce', 'chilli sauce', 'soya sauce', 'ketchup', 'mayonnaise', 'mayo'], note: '' },
  { hsn: '2201', description: 'Packaged drinking water', ratePercent: 5, keywords: ['water bottle', 'packaged water', 'mineral water'], note: '' },
  { hsn: '2202', description: 'Aerated / carbonated soft drinks', ratePercent: 40, keywords: ['coke', 'pepsi', 'soft drink', 'aerated', 'soda', 'sprite', 'thums up'], excludeIf: ['baking', 'bicarbonate'], note: '' },
  { hsn: '2105', description: 'Ice cream', ratePercent: 5, keywords: ['ice cream'], note: '' },
  { hsn: '1806', description: 'Chocolate', ratePercent: 5, keywords: ['chocolate', 'cocoa'], note: '' },
  // Packaging and consumables
  { hsn: '4819', description: 'Paper/paperboard boxes and cartons', ratePercent: 5, keywords: ['carton', 'paper box', 'pizza box', 'kraft box'], note: '' },
  { hsn: '3923', description: 'Plastic containers and packaging', ratePercent: 18, keywords: ['plastic container', 'container', 'cling wrap', 'plastic bag'], note: '' },
  { hsn: '3402', description: 'Detergents and cleaning preparations', ratePercent: 18, keywords: ['detergent', 'dishwash', 'cleaner', 'floor cleaner'], note: '' },
  { hsn: '2711', description: 'LPG (commercial cylinder)', ratePercent: 18, keywords: ['lpg', 'gas cylinder', 'commercial cylinder'], note: '' },
];
