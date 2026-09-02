/**
 * Jalaram Kathiyawadi — put Fast POS on the spot map, the way Sip & Kush runs it.
 *
 * Today the outlet gets the LEGACY QsrPosPage (the flat item grid) and a second,
 * separate "Spot map" nav entry. Sip & Kush gets one screen: Fast POS IS the spot
 * map. The whole difference is one flag.
 *
 *   flags.spotMapOrdering -> SpotMapRouteGate (client/src/pages/owner/SpotMapRouteGate.jsx)
 *                            renders SpotMapPage instead of QsrPosPage at /qsr-pos.
 *
 * Why this outlet needed a code change alongside the flag: /table-map is hidden by
 * SEGMENT (hideForCafe / hideForQsr), and Jalaram is `restro`. Sip & Kush is `cafe`,
 * so its Spot map link was already gone. Flipping the flag here without the nav rule
 * would leave the floor listed twice — "Spot map" (legacy) beside "Fast POS" (spot
 * map). The matching `hideForSpotMapOrdering` rule in OwnerLayout.jsx drops the
 * legacy link whenever this flag is on. That rule ships with this change; until the
 * client is deployed, the flag alone still switches the screen — the duplicate nav
 * entry is all that lingers.
 *
 * What else the flag turns on (the full non-test blast radius, all additive):
 *   - table.controller.js  — settling a spot auto-serves any still-open items
 *   - createManualOrder    — counter/takeaway orders also get a daily tokenNumber
 *   - NotificationBell     — bill/waiter alerts deep-link to /qsr-pos?highlight=N
 *                            instead of the /table-map this outlet no longer shows
 *   - KitchenDisplay       — passes spotServe to the Pickup Board
 *
 * NOT touched: segment (stays `restro` — it is a full-service restaurant, and
 * flipping it to `cafe` would relabel the whole dashboard), plan.tier, customLabel,
 * isActive, featureOverrides, settings.serviceModel, and every billing date.
 *
 * Reversing it is the same script's inverse: set flags.spotMapOrdering back to false
 * (superadmin -> Flags card also toggles it; it is on the FLAG_WHITELIST).
 *
 *   node src/scripts/fix-jk-enable-spotmap-ordering.js            # DRY RUN
 *   node src/scripts/fix-jk-enable-spotmap-ordering.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

/** Fast POS is the screen being swapped — without it the flag has nothing to act on. */
const REQUIRED_FEATURE = 'fastPos';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);

  // Refuse on anything but the outlet this script was written against. A flag flip
  // is cheap to apply and easy to aim at the wrong store.
  if (!EXPECTED_NAME.test(r.name || '')) {
    throw new Error(`${RID} is "${r.name?.trim()}", not Jalaram Kathiyawadi — refusing.`);
  }

  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);
  console.log(`plan  : ${r.plan?.tier} "${r.plan?.customLabel}" · active=${r.plan?.isActive}\n`);

  const hasFastPos = r.plan?.featureOverrides?.[REQUIRED_FEATURE] === true;
  if (!hasFastPos) {
    throw new Error(
      `featureOverrides.${REQUIRED_FEATURE} is not on — the spot map would have no nav entry.\n`
      + '  Run fix-jk-enable-fastpos-register.js first.',
    );
  }

  const before = r.flags?.spotMapOrdering === true;
  console.log('━━ flags.spotMapOrdering ━━');
  console.log(`  before: ${before}`);
  if (before) {
    console.log('  (already on — nothing to do)');
  } else {
    console.log(`  after : true   ${APPLY ? '✓ written' : 'WOULD write'}`);
  }

  if (APPLY && !before) {
    await Restaurant.updateOne({ _id: RID }, { $set: { 'flags.spotMapOrdering': true } });
    const fresh = await Restaurant.findById(RID).lean();
    if (fresh.flags?.spotMapOrdering !== true) throw new Error('write did not stick — check manually');
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Fast POS (/qsr-pos) now renders the spot map.');
  console.log('  segment / plan / featureOverrides / serviceModel / billing all untouched.');
  console.log('  The duplicate "Spot map" nav entry clears once the client deploys.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
