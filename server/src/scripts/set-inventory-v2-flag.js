import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { __clearFlagCache } from '../services/v2/inventoryFlag.js';

/**
 * The only writer of `Restaurant.flags.inventoryV2`.
 *
 * This flag is load-bearing for safety, not just for feature routing:
 * migrate-inventory-v2.js refuses to run against an outlet that has it set,
 * because re-migrating a trading outlet would roll back inventory it is
 * actively using. So cutover must set this flag BEFORE any v2 traffic
 * reaches the outlet, and clear it before any deliberate re-migration.
 *
 * Turning it ON also clears stale sold-out marks — see below.
 *
 * @param {string|ObjectId} restaurantId
 * @param {boolean} enabled
 * @returns {Promise<{ restaurantId: string, enabled: boolean, previous: boolean,
 *   clearedSoldOut: number }>}
 */
export async function setInventoryV2Flag(restaurantId, enabled) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const before = await Restaurant.findById(rid).select('flags.inventoryV2').lean();
  if (!before) throw new Error(`Restaurant ${restaurantId} not found`);

  await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.inventoryV2': !!enabled } });

  const clearedSoldOut = enabled ? await clearStaleSoldOut(rid) : 0;

  // The router memoises the flag for 30s. Cutover is exactly the moment that
  // cache is wrong, and this script runs in the same process as nothing else,
  // but a caller that imports it (a superadmin action, a test) shares the map.
  __clearFlagCache();

  return {
    restaurantId: String(rid),
    enabled: !!enabled,
    previous: before.flags?.inventoryV2 === true,
    clearedSoldOut,
  };
}

/**
 * Cutover precondition 2: an outlet must not inherit yesterday's legacy sold-outs.
 *
 * A dish left at `isAvailable: false` / `unavailableReason: 'sold_out'` by the
 * legacy per-dish counter stays dark **permanently** once the flag is on. The
 * midnight cron that used to revive it skips v2 outlets now (Task 9), and the v2
 * engine only re-evaluates a dish when one of its ingredients moves — which, for
 * a dish nobody can order, never happens. So the mark has to be cleared in the
 * same operation that sets the flag.
 *
 * Two things are deliberately left alone, because both are the owner speaking
 * rather than the counter: an explicit `unavailableReason: 'manual'`, and
 * anything in `availabilityMode: 'manual'` — the same hold the recompute itself
 * refuses to override. Only `sold_out` on an auto-mode dish is the counter's.
 */
async function clearStaleSoldOut(rid) {
  const res = await MenuItem.updateMany(
    {
      restaurantId: rid,
      isAvailable: false,
      unavailableReason: 'sold_out',
      availabilityMode: { $ne: 'manual' },
    },
    { $set: { isAvailable: true, unavailableReason: null } },
  );
  return res.modifiedCount ?? 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  const state = process.argv[3];
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId || !['on', 'off'].includes(state)) {
    console.error('Usage: node src/scripts/set-inventory-v2-flag.js <restaurantId> <on|off>');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await setInventoryV2Flag(restaurantId, state === 'on');
  console.log(JSON.stringify(result, null, 2));
  console.log(result.enabled
    ? `\nOutlet is now on inventory v2. The migration script will refuse to re-run against it.\n${result.clearedSoldOut} dish(es) carrying a stale "sold out" mark from the legacy counter were put back on the menu; manual holds were left alone.`
    : '\nOutlet is back on legacy inventory. Nothing on the menu was changed — the midnight reset owns availability again.');
  await mongoose.disconnect();
}
