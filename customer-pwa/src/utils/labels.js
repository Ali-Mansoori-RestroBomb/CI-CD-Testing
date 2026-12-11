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

const CLOUD_KITCHEN_LABELS = {
  table: 'Order', tables: 'Orders', tableMap: 'Orders',
  served: 'Delivered', preparing: 'Preparing', received: 'Received',
  kitchen: 'Kitchen', takeOrder: 'New order',
  starters: 'Starters', mainCourse: 'Main Course',
  riceBread: 'Rice/Bread', desserts: 'Desserts',
  beverages: 'Beverages', chefSpecial: "Chef's special",
  todaysSpecial: "Today's special",
  course: 'Course',
};

export function getLabels(segment) {
  if (segment === 'cafe') return CAFE_LABELS;
  if (segment === 'cloud_kitchen') return CLOUD_KITCHEN_LABELS;
  return DEFAULT_LABELS;
}
