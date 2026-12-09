import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import RecipeV2 from '../models/v2/Recipe.js';
import { canConvertUnit } from '../utils/unitConvert.js';
import { __clearFlagCache } from '../services/v2/inventoryFlag.js';
import { recomputeWholeMenuV2 } from '../services/v2/recomputeAvailability.js';
import { applyAutoAvailability, emitAvailabilityChange } from '../services/stockMutator.service.js';
import { getIO } from '../sockets/io.js';

/**
 * The only writer of `Restaurant.flags.inventoryV2`.
 *
 * This flag is load-bearing for safety, not just for feature routing:
 * migrate-inventory-v2.js refuses to run against an outlet that has it set,
 * because re-migrating a trading outlet would roll back inventory it is
 * actively using. So cutover must set this flag BEFORE any v2 traffic
 * reaches the outlet, and clear it before any deliberate re-migration.
 *
 * Turning it ON is therefore a menu operation as much as a flag write. In order:
 * it checks that the outlet will still HAVE a sold-out mechanism afterwards
 * (`assertSoldOutSurvives`), clears stale legacy marks (`clearStaleSoldOut`),
 * and then recomputes the whole menu from v2 rules (`recomputeWholeMenuV2`) so
 * the clear does not leave a genuinely-empty dish back on sale.
 *
 * Turning it OFF does the SAME TWO STEPS in the other engine's terms, and has
 * to: spec §10 lists "reversible by flag" as the migration's mitigation, and it
 * was not. A dish the v2 engine had darkened stayed dark after a rollback with
 * nobody left to revive it — the midnight cron only refills dishes carrying
 * `stockTrackingEnabled` and a `dailyStock`, which a recipe-driven outlet does
 * not have, and legacy's incremental recompute only fires when an ingredient
 * moves, which never happens for a dish nobody can order. So a rollback clears
 * v2's sold-out marks and then re-derives from the legacy recipes
 * (`applyAutoAvailability`, legacy's own turn-on sweep). Both directions sit
 * behind the same auto-disable switches, so an outlet that never opted into
 * auto-darkening gets a shadow pass and no menu change, in either direction.
 *
 * @param {string|ObjectId} restaurantId
 * @param {boolean} enabled
 * @param {{ acceptNoSoldOut?: boolean }} [opts]
 *   `acceptNoSoldOut` is the operator saying, on purpose, that this outlet may
 *   cut over with no sold-out mechanism at all. See `assertSoldOutSurvives`.
 * @returns {Promise<{ restaurantId: string, enabled: boolean, previous: boolean,
 *   clearedSoldOut: number, recomputed: number, announced: boolean,
 *   refused?: true, reason?: string }>}
 *   `announced` is false when there was no socket server in this process to
 *   announce on — which is the case for every CLI run. See the note where the
 *   CLI prints its result.
 */
export async function setInventoryV2Flag(restaurantId, enabled, opts = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const before = await Restaurant.findById(rid)
    .select('flags.inventoryV2 flags.unifiedInventory settings.inventory.autoDisableOnZeroStock')
    .lean();
  if (!before) throw new Error(`Restaurant ${restaurantId} not found`);
  const previous = before.flags?.inventoryV2 === true;

  if (enabled) {
    const refusal = await assertSoldOutSurvives(rid, before, opts);
    // Refuse BEFORE the flag write. A half-done cutover is worse than none.
    if (refusal) {
      return {
        restaurantId: String(rid), enabled: false, previous,
        clearedSoldOut: 0, recomputed: 0, announced: false,
        refused: true, reason: refusal,
      };
    }
  }

  await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.inventoryV2': !!enabled } });

  // The router memoises the flag for 30s, and this is exactly the moment that
  // cache is wrong. Clear it BEFORE the sweep below, not after: the sweep runs
  // through recomputeAvailabilityV2, which refuses to touch a menu it believes
  // legacy still owns — a stale `false` here would silently no-op the recompute.
  __clearFlagCache();

  // A rollback only has something to undo if the outlet was actually on v2. An
  // `off` re-run against an outlet that is already off must change nothing —
  // sweeping there would clear sold-out marks the LEGACY per-dish counter had
  // made, on an outlet that never left legacy.
  const changingHands = enabled || previous;

  const clearedSoldOut = changingHands ? await clearStaleSoldOut(rid) : 0;
  // Clear, THEN recompute. The clear is deliberately indiscriminate — it cannot
  // tell yesterday's stale mark from a dish that really is out — so on its own it
  // puts genuinely-empty dishes back on sale and leaves them there: the
  // incremental recompute only fires for ingredients that move, and nothing moves
  // for a dish nobody can order. Legacy pairs its own turn-on with exactly this
  // full sweep (applyAutoAvailability), which is also what the rollback below
  // uses — by then the flag is off and the cache cleared, so it takes the legacy
  // branch and reads legacy recipes against legacy stock.
  let recomputed = 0;
  if (enabled) {
    recomputed = (await recomputeWholeMenuV2(rid)).affectedMenuItemIds.length;
  } else if (changingHands) {
    recomputed = (await applyAutoAvailability(rid)).affectedMenuItemIds.length;
  }

  return {
    restaurantId: String(rid),
    enabled: !!enabled,
    previous,
    clearedSoldOut,
    recomputed,
    // Lines the migration copied verbatim whose unit the engine counts at factor 1.
    // Reported, not refused: the recipe editor that fixes them only opens once
    // the flag is on. Fix every one before the outlet's next sale.
    unitMismatches: enabled ? await findUnitMismatches(rid) : [],
    // Whether the menu change above actually reached anyone. See the CLI block.
    announced: !!getIO(),
  };
}

/**
 * Every recipe line at this outlet whose unit cannot convert to its
 * ingredient's stock unit. saveRecipe refuses these now, but migrated rules
 * were copied from legacy without that check, and the deduction engine
 * (toBaseQuantity) counts such a line at factor 1 — "500 g" of a piece
 * ingredient takes out 500 pieces per sale.
 *
 * @returns {Promise<Array<{ scope: string, match: string, ingredient: string, lineUnit: string, stockUnit: string }>>}
 */
export async function findUnitMismatches(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [rules, ings] = await Promise.all([
    RecipeV2.find({ restaurantId: rid }).select('scope match lines.ingredientId lines.unit').lean(),
    IngredientV2.find({ restaurantId: rid }).select('name unit').lean(),
  ]);
  const byId = new Map(ings.map((i) => [String(i._id), i]));
  const out = [];
  for (const r of rules) {
    for (const l of r.lines || []) {
      const ing = byId.get(String(l.ingredientId));
      if (!ing || canConvertUnit(l.unit, ing.unit)) continue;
      out.push({ scope: r.scope, match: r.match, ingredient: ing.name, lineUnit: l.unit, stockUnit: ing.unit });
    }
  }
  return out;
}

/**
 * Cutover precondition 3: the outlet must still be able to sell out afterwards.
 *
 * Legacy has TWO sold-out mechanisms and only one of them was ever behind
 * `autoDisableOnZeroStock`:
 *
 *   1. the per-dish `stockTrackingEnabled` counter (`deductItemStock`) — ungated,
 *      it darkens a dish the moment `stockRemaining` hits zero; and
 *   2. `recomputeAvailability` in stockMutator.service.js — gated.
 *
 * Tasks 6 and 9 have already stood (1) down for v2 outlets: the punch path skips
 * `deductItemStock` and the midnight cron skips the reset. The v2 engine replaces
 * (2) — behind the same gate, on purpose, so no outlet's menu changes the day it
 * cuts over. Which leaves a hole for the DEFAULT outlet shape, which is most of
 * them: no `settings.inventory`, no `flags.unifiedInventory`, some dishes on the
 * per-dish counter. Cutting that outlet over stands mechanism (1) down, runs
 * mechanism (2) in shadow, and — via clearStaleSoldOut — revives whatever was
 * already marked. Sold-out does not change owner there; it disappears.
 *
 * Mirroring the gate for one mechanism while the other is gone is not
 * behaviour-preserving, so the operator has to choose in the open. Two ways out:
 * turn `settings.inventory.autoDisableOnZeroStock` on first (the replacement), or
 * pass `acceptNoSoldOut` and mean it.
 *
 * @returns {Promise<string|null>} the refusal message, or null to proceed
 */
async function assertSoldOutSurvives(rid, restaurant, opts) {
  if (opts?.acceptNoSoldOut === true) return null;

  const autoDisable =
    restaurant.flags?.unifiedInventory === true ||
    restaurant.settings?.inventory?.autoDisableOnZeroStock === true;
  if (autoDisable) return null; // the v2 engine will persist; mechanism (2) is live

  const tracked = await MenuItem.countDocuments({ restaurantId: rid, stockTrackingEnabled: true });
  if (tracked === 0) return null; // nothing to lose — mechanism (1) was never in use

  return [
    `${tracked} dish(es) at this outlet sell out today through the per-dish stock counter,`,
    'and auto-disable is off, so the v2 rule engine will not replace it: cutting over now',
    'would leave this outlet with NO way to mark anything sold out, and would put the dishes',
    'currently marked sold out back on sale.',
    '',
    'Choose one:',
    '  1. Turn on Settings → Inventory → "auto-disable on zero stock" for this outlet first,',
    '     so the rule engine takes the counter\'s place (recommended), then re-run this.',
    '  2. Re-run with --accept-no-sold-out to cut over anyway and run with no sold-out',
    '     mechanism until auto-disable is turned on.',
  ].join('\n');
}

/**
 * Cutover precondition 2: an outlet must not inherit yesterday's legacy sold-outs.
 *
 * A dish left at `isAvailable: false` / `unavailableReason: 'sold_out'` by the
 * legacy per-dish counter stays dark **permanently** once the flag is on. The
 * midnight cron that used to revive it skips v2 outlets now (Task 9), and the v2
 * engine only re-evaluates a dish when one of its ingredients moves — which, for
 * a dish nobody can order, never happens. So the mark has to be cleared in the
 * same operation that changes the flag — and then re-derived, which the caller does.
 *
 * Two things are deliberately left alone, because both are the owner speaking
 * rather than the counter: an explicit `unavailableReason: 'manual'`, and
 * anything in `availabilityMode: 'manual'` — the same hold the recompute itself
 * refuses to override. Only `sold_out` on an auto-mode dish is the counter's.
 *
 * Symmetric: a ROLLBACK runs the same sweep, because the marks needing clearing
 * are then v2's and legacy has no mechanism that would ever revive them (see
 * `setInventoryV2Flag`). The caller re-derives afterwards in whichever engine now
 * owns the field.
 *
 * It attempts to announce what it changed, for the same reason every other writer
 * of this field does (legacy `clearStockDisables` included): a PWA, KDS or
 * dashboard that is already open renders pre-cutover availability until something
 * tells it otherwise. Under `npm run inventory-v2:flag` that attempt is a no-op —
 * `emitAvailabilityChange` resolves the socket server through `getIO()`, and
 * `setIO` is called from exactly one place, `server.js`, so a one-shot script
 * process has none. The caller reports that as `announced: false` and the CLI
 * prints what to do instead; do not read this call as a delivery guarantee.
 */
async function clearStaleSoldOut(rid) {
  const stale = await MenuItem.find({
    restaurantId: rid,
    isAvailable: false,
    unavailableReason: 'sold_out',
    availabilityMode: { $ne: 'manual' },
  }).select('_id').lean();
  if (!stale.length) return 0;

  const ids = stale.map((m) => m._id);
  const res = await MenuItem.updateMany(
    { _id: { $in: ids }, restaurantId: rid },
    { $set: { isAvailable: true, unavailableReason: null } },
  );
  emitAvailabilityChange(String(rid), ids.map(String), 'stock');
  return res.modifiedCount ?? ids.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  const state = process.argv[3];
  const acceptNoSoldOut = process.argv.includes('--accept-no-sold-out');
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId || !['on', 'off'].includes(state)) {
    console.error('Usage: node src/scripts/set-inventory-v2-flag.js <restaurantId> <on|off> [--accept-no-sold-out]');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await setInventoryV2Flag(restaurantId, state === 'on', { acceptNoSoldOut });
  console.log(JSON.stringify(result, null, 2));
  if (result.refused) {
    console.log(`\nREFUSED — the flag was not set.\n\n${result.reason}`);
    await mongoose.disconnect();
    process.exit(1);
  }
  if (result.unitMismatches?.length) {
    console.log(`\nWARNING — ${result.unitMismatches.length} recipe line(s) use a unit that does not convert and will be MISCOUNTED on every sale until fixed in Inventory → Recipes:`);
    for (const m of result.unitMismatches) console.log(`  ${m.scope} ${m.match}: ${m.ingredient} — line in "${m.lineUnit}", stock in "${m.stockUnit}"`);
  }
  console.log(result.enabled
    ? `\nOutlet is now on inventory v2. The migration script will refuse to re-run against it.\n${result.clearedSoldOut} dish(es) carrying a stale "sold out" mark from the legacy counter were put back on the menu; manual holds were left alone.\nThe whole menu was then re-derived from the v2 rules: ${result.recomputed} dish(es) changed.`
    : `\nOutlet is back on legacy inventory — availability belongs to the legacy engine and the midnight reset again.\n${result.clearedSoldOut} dish(es) carrying a "sold out" mark the rule engine had made were put back on the menu; manual holds were left alone.\nThe whole menu was then re-derived from the legacy recipes: ${result.recomputed} dish(es) changed.`);

  // The one thing this script CANNOT do, said plainly rather than left to be
  // discovered. Every writer of MenuItem.isAvailable announces itself on
  // `menu:availability_changed`, and the sweep above tried to — but
  // `emitAvailabilityChange` resolves the server through `getIO()`, and `setIO`
  // is called from exactly one place, `server.js`. A CLI process is not that
  // process, so the emit is a no-op every single time this is run the documented
  // way, while the plan treats the announcement as load-bearing.
  //
  // Not worth building: this process has no clients attached to it — they are
  // attached to the API workers — so "making the CLI announce" means either
  // standing up a socket server nobody is connected to, or adding a Redis
  // emitter and a hard Redis dependency to a script that today needs only
  // MONGODB_URI. The operator already has to restart the workers for the 30s
  // flag cache, and a restart is a STRONGER refresh than the event: it drops
  // every socket, so every PWA, KDS and dashboard reconnects and refetches.
  if (!result.announced) {
    console.log(
      '\nNo `menu:availability_changed` event was sent — a CLI process has no socket server,'
      + '\nso every PWA, KDS and dashboard currently open is still rendering the availability it'
      + '\nhad before this ran. Each API worker also caches this flag for up to 30 seconds and'
      + '\nkeeps routing punches to the old engine until it expires.'
      + '\n\nRestart the API workers now (`pm2 reload <app>`). That clears both: the flag cache,'
      + '\nand every open client, which reconnects and refetches the menu.'
      + '\nCut over during a quiet minute.',
    );
  }
  await mongoose.disconnect();
}
