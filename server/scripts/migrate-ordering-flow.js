import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: resolve(__dirname, '../.env') });

async function migrate() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB');

  const Restaurant = mongoose.connection.collection('restaurants');

  const guidedRestaurants = await Restaurant.find({
    'settings.orderingFlow.mode': 'guided',
    'settings.orderingFlow.decisionTree': { $exists: true, $ne: [] },
  }).toArray();

  console.log(`Found ${guidedRestaurants.length} restaurants with guided ordering flow`);

  for (const r of guidedRestaurants) {
    const oldTree = r.settings.orderingFlow.decisionTree;
    if (!oldTree || oldTree.length === 0) continue;

    try {
      const newNodes = [];
      const rootNodeOptions = oldTree[0]?.options || [];

      for (const oldNode of oldTree) {
        for (const opt of oldNode.options || []) {
          const nodeId = `${oldNode.id}_${opt.label.toLowerCase().replace(/\s+/g, '_')}`;

          if (opt.nextNodeId) {
            const targetNode = oldTree.find((n) => n.id === opt.nextNodeId);
            if (targetNode) {
              const childIds = (targetNode.options || []).map(
                (o) => `${targetNode.id}_${o.label.toLowerCase().replace(/\s+/g, '_')}`
              );
              newNodes.push({
                id: nodeId,
                label: opt.label,
                children: childIds,
              });
            }
          } else if (opt.categories?.length > 0) {
            const MenuItemColl = mongoose.connection.collection('menuitems');
            const items = await MenuItemColl.find({
              restaurantId: r._id,
              category: { $in: opt.categories },
              isAvailable: true,
            })
              .project({ _id: 1 })
              .toArray();

            newNodes.push({
              id: nodeId,
              label: opt.label,
              menuItemIds: items.map((i) => i._id),
            });
          }
        }
      }

      const rootChildIds = rootNodeOptions.map(
        (o) => `${oldTree[0].id}_${o.label.toLowerCase().replace(/\s+/g, '_')}`
      );

      await Restaurant.updateOne(
        { _id: r._id },
        {
          $set: {
            'settings.guidedFlow': {
              enabled: true,
              rootChildren: rootChildIds,
              nodes: newNodes,
            },
          },
        }
      );

      console.log(`Migrated restaurant ${r.name} (${r._id}): ${newNodes.length} nodes`);
    } catch (err) {
      console.error(`Failed to migrate ${r.name} (${r._id}):`, err.message);
    }
  }

  const directResult = await Restaurant.updateMany(
    {
      $or: [
        { 'settings.orderingFlow.mode': 'direct' },
        { 'settings.orderingFlow': { $exists: false } },
      ],
      'settings.guidedFlow': { $exists: false },
    },
    {
      $set: {
        'settings.guidedFlow': { enabled: false },
      },
    }
  );

  console.log(`Set ${directResult.modifiedCount} restaurants to guidedFlow.enabled = false`);

  await mongoose.disconnect();
  console.log('Migration complete');
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
