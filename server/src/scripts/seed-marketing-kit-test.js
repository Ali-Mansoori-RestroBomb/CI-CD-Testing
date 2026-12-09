import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

const URI = process.env.MONGODB_URI_DEV;
if (!URI || !URI.includes('restrobomb_test')) {
  console.error(
    'Refusing to run: MONGODB_URI_DEV must point at restrobomb_test (dev). Got:',
    URI ? URI.replace(/\/\/[^@]*@/, '//***@') : 'unset'
  );
  process.exit(1);
}

await mongoose.connect(URI);
let restaurant = await Restaurant.findOne({ 'owner.email': 'mk-demo@restrobomb.com' });
if (restaurant) {
  console.log('exists:', restaurant._id.toString());
} else {
  restaurant = await Restaurant.create({
    name: 'MK Demo Cafe',
    owner: { name: 'MK Demo', email: 'mk-demo@restrobomb.com', phone: '9999900000', passwordHash: 'seed-only' },
    plan: { tier: 'marketing', isActive: true },
    settings: {
      marketing: {
        googleReviewUrl: 'https://search.google.com/local/writereview?placeid=ChIJdemo',
        instagramHandle: 'restrobomb',
        followRewardText: 'Free cookie with your next chai',
        todaySpecial: { text: 'Adrak chai + bun maska @ 99', updatedAt: new Date() },
      },
    },
  });
  console.log('created:', restaurant._id.toString());
}

const menuCount = await MenuItem.countDocuments({ restaurantId: restaurant._id });
if (menuCount === 0) {
  const items = [
    { name: 'Adrak Chai', category: 'Chai', price: 49 },
    { name: 'Bun Maska', category: 'Snacks', price: 45 },
    { name: 'Paneer Momos', category: 'Snacks', price: 120 },
    { name: 'Veg Cheese Sandwich', category: 'Snacks', price: 99 },
    { name: 'Cold Coffee', category: 'Beverages', price: 110 },
  ];
  for (const it of items) {
    await MenuItem.create({ ...it, restaurantId: restaurant._id, isAvailable: true });
  }
  console.log('seeded', items.length, 'menu items');
} else {
  console.log('menu already has', menuCount, 'items');
}
await mongoose.disconnect();
