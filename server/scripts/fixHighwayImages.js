// Fix Highway Kitchen menu item images (source.unsplash.com is deprecated/503).
// Replaces imageUrl with loremflickr.com tag-based URLs that resolve to real Flickr photos.
//
// Deterministic: uses ?lock=<hash> so the same menu item always gets the same photo.
// Safe to re-run.
//
// Usage:  cd server && node scripts/fixHighwayImages.js

import 'dotenv/config';
import mongoose from 'mongoose';
import crypto from 'crypto';
import MenuItem from '../src/models/MenuItem.js';

const RESTAURANT_ID = '69e73ba1c1b70c7e9beb2051';

// Category → Flickr search tags (comma-separated, no spaces).
// Tags bias the random pick toward the right kind of photo.
const CATEGORY_TAGS = {
  'Biryani':              'biryani,rice,indian,food',
  'Burger':               'burger,beef,food',
  'Chaap':                'kebab,tandoor,indian,food',
  'Chaat':                'chaat,streetfood,indian',
  'Chinese':              'chinese,noodles,food',
  'Coffee':               'coffee,cafe,latte',
  'Combo':                'thali,platter,indian,food',
  'Dessert':              'dessert,sweet,indian,gulabjamun',
  'Kids Special':         'fries,kids,food,meal',
  'Lassi':                'lassi,yogurt,drink,indian',
  'Milkshake':            'milkshake,drink,dessert',
  'Mocktails':            'mocktail,cocktail,drink,juice',
  'Momos':                'momos,dumpling,dimsum,asian',
  'Non Veg Main Course':  'chicken,curry,indian,food',
  'Non Veg Starters':     'kebab,tandoori,chicken,starter',
  'Paan':                 'paan,betel,leaves,indian',
  'Pan Asian':            'asian,noodles,stirfry,food',
  'Pasta':                'pasta,italian,food',
  'Raita & Salad':        'salad,raita,yogurt,fresh',
  'Roti And Rice':        'naan,roti,rice,indian',
  'Sandwich':             'sandwich,bread,lunch',
  'Soup':                 'soup,bowl,warm,food',
  'Thali':                'thali,platter,indian,food',
  'Veg Main Course':      'paneer,curry,indian,vegetarian',
  'Veg Starters':         'paneer,tikka,starter,indian',
  'Wrap':                 'wrap,roll,kathi,food',
};

function seedHash(name) {
  return parseInt(crypto.createHash('md5').update(name).digest('hex').slice(0, 8), 16);
}

function imageFor(category, name) {
  const tags = CATEGORY_TAGS[category] || 'indian,food,restaurant';
  const lock = seedHash(name);
  return `https://loremflickr.com/400/400/${tags}?lock=${lock}`;
}

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error('✗ MONGODB_URI missing in server/.env');
    process.exit(1);
  }

  console.log('→ Connecting to MongoDB...');
  await mongoose.connect(process.env.MONGODB_URI);

  const items = await MenuItem.find({ restaurantId: RESTAURANT_ID }).select('_id name category imageUrl').lean();
  console.log(`→ Found ${items.length} menu items for Highway Kitchen`);

  const ops = items.map((it) => ({
    updateOne: {
      filter: { _id: it._id },
      update: { $set: { imageUrl: imageFor(it.category, it.name) } },
    },
  }));

  if (ops.length === 0) {
    console.log('✓ Nothing to update.');
    await mongoose.disconnect();
    return;
  }

  const res = await MenuItem.bulkWrite(ops, { ordered: false });
  console.log(`✓ Matched ${res.matchedCount}, modified ${res.modifiedCount}`);

  const sample = await MenuItem.findOne({ restaurantId: RESTAURANT_ID }).select('name category imageUrl').lean();
  console.log(`\nSample: ${sample.category} / ${sample.name}`);
  console.log(`  → ${sample.imageUrl}`);

  await mongoose.disconnect();
  console.log('\n✓ Done.');
}

main().catch((err) => {
  console.error('✗ Error:', err);
  process.exit(1);
});
