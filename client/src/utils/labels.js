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
  return segment === 'cafe' ? CAFE_LABELS : DEFAULT_LABELS;
}
