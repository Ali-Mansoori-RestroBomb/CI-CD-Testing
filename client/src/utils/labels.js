/**
 * Segment-aware labels. Cafe uses barista-friendly terms throughout the dashboard.
 */

const CAFE_LABELS = {
  table: 'Spot', tables: 'Spots', tableMap: 'Spot map',
  served: 'Picked up', preparing: 'Making', received: 'Open',
  kitchen: 'Pickup Board', takeOrder: 'New order',
  waiterUpsell: 'Counter upsell', serviceSlots: 'Shift hours',
  aov: 'Avg. spend', prepTime: 'Make time',
  starters: 'Snacks', mainCourse: 'Mains',
  riceBread: 'Sides', desserts: 'Desserts',
  beverages: 'Drinks', chefSpecial: 'House special',
  todaysSpecial: "Today's pick",
  breakfast: 'Morning rush', lunch: 'Afternoon',
  dinner: 'Evening', lateNight: 'Late night',
  course: 'Queue position', station: 'Station',
  kitchenSettings: 'Board settings',
};

const CLOUD_KITCHEN_LABELS = {
  table: '—', tables: '—', tableMap: '—',
  served: 'Delivered', preparing: 'Preparing', received: 'Received',
  kitchen: 'KDS', takeOrder: 'New order',
  waiterUpsell: 'Upsell', serviceSlots: 'Service slots',
  aov: 'AOV', prepTime: 'Prep time',
  starters: 'Starters', mainCourse: 'Main Course',
  riceBread: 'Rice/Bread', desserts: 'Desserts',
  beverages: 'Beverages', chefSpecial: "Chef's special",
  todaysSpecial: "Today's special",
  breakfast: 'Breakfast', lunch: 'Lunch',
  dinner: 'Dinner', lateNight: 'Late night',
  course: 'Course', station: 'Station',
  kitchenSettings: 'Kitchen settings',
};

const QSR_LABELS = {
  table: 'Counter', tables: 'Counters', tableMap: 'Counter',
  served: 'Served', preparing: 'Making', received: 'Received',
  kitchen: 'Token Board', takeOrder: 'New order',
  waiterUpsell: 'Upsell', serviceSlots: 'Service slots',
  aov: 'Avg. ticket', prepTime: 'Make time',
  starters: 'Sides', mainCourse: 'Mains',
  riceBread: 'Add-ons', desserts: 'Desserts',
  beverages: 'Drinks', chefSpecial: 'Signature',
  todaysSpecial: "Today's special",
  breakfast: 'Morning', lunch: 'Afternoon',
  dinner: 'Evening', lateNight: 'Late night',
  course: 'Token', station: 'Station',
  kitchenSettings: 'Board settings',
};

const DEFAULT_LABELS = {
  table: 'Table', tables: 'Tables', tableMap: 'Table map',
  served: 'Served', preparing: 'Preparing', received: 'Received',
  kitchen: 'Kitchen', takeOrder: 'Take order',
  waiterUpsell: 'Waiter upsell', serviceSlots: 'Service slots',
  aov: 'AOV', prepTime: 'Prep time',
  starters: 'Starters', mainCourse: 'Main Course',
  riceBread: 'Rice/Bread', desserts: 'Desserts',
  beverages: 'Beverages', chefSpecial: "Chef's special",
  todaysSpecial: "Today's special",
  breakfast: 'Breakfast (6–11)', lunch: 'Lunch (11–15)',
  dinner: 'Dinner (15–21)', lateNight: 'Late night (21–6)',
  course: 'Course', station: 'Station',
  kitchenSettings: 'Kitchen settings',
};

export function getLabels(segment) {
  if (segment === 'cafe') return CAFE_LABELS;
  if (segment === 'qsr') return QSR_LABELS;
  if (segment === 'cloud_kitchen') return CLOUD_KITCHEN_LABELS;
  return DEFAULT_LABELS;
}
