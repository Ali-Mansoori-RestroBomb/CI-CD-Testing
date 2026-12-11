/**
 * Trigger AI features for a demo restaurant.
 *
 * Usage:
 *   RESTAURANT_ID=69a9a9afd8c7faa0e4f76bf3 node src/scripts/triggerAiFeatures.js
 *
 * Triggers: digest, mood presets, health score, co-occurrence map, frequent items
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

const RESTAURANT_ID = process.env.RESTAURANT_ID;
if (!RESTAURANT_ID) { console.error('Set RESTAURANT_ID'); process.exit(1); }

await mongoose.connect(process.env.MONGODB_URI);

// Import models (needed so Mongoose registers them)
await import('../models/Restaurant.js');
await import('../models/Order.js');
await import('../models/Review.js');
await import('../models/MenuItem.js');
await import('../models/Recipe.js');
await import('../models/Ingredient.js');
await import('../models/Complaint.js');
await import('../models/DailyStock.js');
await import('../models/Customer.js');
await import('../models/Table.js');
await import('../models/TableSession.js');
await import('../models/Staff.js');
await import('../models/Session.js');

const Restaurant = mongoose.model('Restaurant');

console.log('Triggering AI features for:', RESTAURANT_ID);

// 1. Generate Digest
console.log('\n1. Generating AI digest...');
try {
  // Clear last digest date so it regenerates
  await Restaurant.updateOne(
    { _id: RESTAURANT_ID },
    { $unset: { digestLastAt: 1 } }
  );
  const { generateAndSaveDigest } = await import('../services/digest.service.js');
  await generateAndSaveDigest(RESTAURANT_ID);
  const r = await Restaurant.findById(RESTAURANT_ID).select('digestLastText digestLastBriefing').lean();
  console.log('   Digest generated:', r.digestLastText ? r.digestLastText.substring(0, 100) + '...' : 'FAILED');
  if (r.digestLastBriefing) {
    console.log('   Briefing:', JSON.stringify(r.digestLastBriefing).substring(0, 150) + '...');
  }
} catch (err) {
  console.error('   Digest error:', err.message);
}

// 2. Refresh Mood Presets
console.log('\n2. Refreshing mood presets...');
try {
  const moodModule = await import('../services/moodPresets.service.js');
  const { PRD_MOODS, MOOD_LABELS, generateSuggestionsForMood } = moodModule;
  const MenuItem = mongoose.model('MenuItem');
  const items = await MenuItem.find({ restaurantId: RESTAURANT_ID, isAvailable: true })
    .select('name category price isVeg description')
    .lean();

  if (items.length > 0) {
    const presets = {};
    for (const mood of PRD_MOODS) {
      try {
        const suggestions = await generateSuggestionsForMood(mood, items);
        if (suggestions) {
          presets[mood] = { label: MOOD_LABELS[mood] || mood, items: suggestions };
          console.log(`   ${mood}: ${suggestions.length} suggestions`);
        }
      } catch (e) {
        console.log(`   ${mood}: skipped (${e.message})`);
      }
    }
    if (Object.keys(presets).length > 0) {
      await Restaurant.updateOne(
        { _id: RESTAURANT_ID },
        { $set: { moodPresets: { generatedAt: new Date(), presets } } }
      );
      console.log('   Mood presets saved');
    }
  }
} catch (err) {
  console.error('   Mood presets error:', err.message);
}

// 3. Build co-occurrence map (for upsell)
console.log('\n3. Building co-occurrence map (upsell)...');
try {
  const { buildCooccurrenceMap } = await import('../services/cooccurrence.service.js');
  await buildCooccurrenceMap(RESTAURANT_ID);
  console.log('   Co-occurrence map built');
} catch (err) {
  console.error('   Co-occurrence error:', err.message);
}

// 4. Update frequent items
console.log('\n4. Updating frequent items...');
try {
  const Order = mongoose.model('Order');
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const pipeline = [
    { $match: { restaurantId: new mongoose.Types.ObjectId(RESTAURANT_ID), createdAt: { $gte: thirtyDaysAgo }, status: { $in: ['served', 'delivered'] } } },
    { $unwind: '$items' },
    { $group: { _id: '$items.menuItemId', count: { $sum: '$items.quantity' } } },
    { $sort: { count: -1 } },
    { $limit: 10 },
  ];
  const topItems = await Order.aggregate(pipeline);
  const ids = topItems.map(t => t._id).filter(Boolean);
  if (ids.length > 0) {
    await Restaurant.updateOne(
      { _id: RESTAURANT_ID },
      { $set: { 'settings.frequentItemIds': ids } }
    );
    console.log(`   ${ids.length} frequent items updated`);
  }
} catch (err) {
  console.error('   Frequent items error:', err.message);
}

// 5. Health score
console.log('\n5. Running health score...');
try {
  const { runHealthScoreCron } = await import('../services/healthScore.service.js');
  // Health score cron processes all restaurants, let's call it
  await runHealthScoreCron();
  const r = await Restaurant.findById(RESTAURANT_ID).select('healthScore').lean();
  console.log('   Health score:', r.healthScore);
} catch (err) {
  console.error('   Health score error:', err.message);
}

console.log('\n✓ AI features triggered!');
await mongoose.disconnect();
