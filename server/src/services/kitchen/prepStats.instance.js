import KitchenStat from '../../models/KitchenStat.js';
import { createPrepStats } from './prepStats.service.js';

const prepStats = createPrepStats({
  load: async (rid) => {
    const rows = await KitchenStat.find({ restaurantId: rid }).lean();
    const m = new Map();
    for (const r of rows) m.set(String(r.menuItemId), { avgPrepSec: r.avgPrepSec, sampleCount: r.sampleCount });
    return m;
  },
  persist: async (rid, menuItemId, stat) => {
    await KitchenStat.updateOne(
      { restaurantId: rid, menuItemId },
      { $set: { avgPrepSec: stat.avgPrepSec, sampleCount: stat.sampleCount, updatedAt: new Date() } },
      { upsert: true }
    );
  },
});

export default prepStats;
