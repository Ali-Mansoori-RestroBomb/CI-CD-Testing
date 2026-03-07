/**
 * Segment-aware labels for customer PWA.
 */

const CAFE_LABELS = {
  table: 'Spot', tables: 'Spots', tableMap: 'Spot map',
  served: 'Picked up', preparing: 'Making', received: 'Open',
  kitchen: 'Pickup Board', takeOrder: 'New order',
  starters: 'Snacks', mainCourse: 'Mains',
  riceBread: 'Sides', desserts: 'Desserts',
  beverages: 'Drinks', chefSpecial: 'House special',
  todaysSpecial: "Today's pick",
  course: 'Queue position',
};

const DEFAULT_LABELS = {
  table: 'Table', tables: 'Tables', tableMap: 'Table map',
  served: 'Served', preparing: 'Preparing', received: 'Received',
  kitchen: 'Kitchen', takeOrder: 'Take order',
  starters: 'Starters', mainCourse: 'Main Course',
  riceBread: 'Rice/Bread', desserts: 'Desserts',
  beverages: 'Beverages', chefSpecial: "Chef's special",
  todaysSpecial: "Today's special",
  course: 'Course',
};

export function getLabels(segment) {
  return segment === 'cafe' ? CAFE_LABELS : DEFAULT_LABELS;
}
