/**
 * Jalaram Kathiyawadi — switch on Fast POS and Cash Register. Nothing else.
 *
 * The store runs a `custom` "Demo Plan" tier, which grants ZERO features on its
 * own, so its 7 featureOverrides are its entire access. The owner wants those 7
 * kept exactly as they are, plus the QSR Fast POS and the Cash Register screens.
 *
 * Minimum needed, traced through the client:
 *   fastPos      -> Fast POS. Gates the nav item (OwnerLayout.jsx:111) and the
 *                   page itself (QsrPosPage.jsx:543).
 *   shiftReports -> Cash Register. Gates the nav item (OwnerLayout.jsx:55). The
 *                   /cash-register route is otherwise ungated, so without this
 *                   the page exists but nobody can reach it.
 *
 * That is 7 -> 9. No other feature is granted, and none of the 17 override-only
 * features (kioskMode, tokenBoard, comboSuggester, ...) is touched.
 *
 * NOT touched: plan.tier, customLabel, isActive, activatedAt, tableLimitOverride,
 * and every billing date — this store has no currentPeriodEndsAt or trialEndsAt
 * and must keep it that way.
 *
 * `flags` are deliberately left alone too. /qsr-pos runs through
 * SpotMapRouteGate, which renders SpotMapPage when flags.spotMapOrdering is on
 * and the legacy QsrPosPage when it is off. This store has it off, so it gets
 * QsrPosPage — the actual QSR Fast POS the owner asked for. Turning that flag on
 * would silently swap the screen for SpotMap.
 *
 *   node src/scripts/fix-jk-enable-fastpos-register.js            # DRY RUN
 *   node src/scripts/fix-jk-enable-fastpos-register.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';

/** Exactly what the store is expected to have before the change. */
const EXPECTED_EXISTING = [
  'analytics', 'waitlist', 'groupOrder', 'push', 'invoice', 'csvImport', 'onlinePayments',
];
const TO_ADD = {
  fastPos: 'Fast POS  (/qsr-pos nav + page guard)',
  shiftReports: 'Cash Register  (/cash-register nav entry)',
};

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);
  console.log(`plan  : ${r.plan?.tier} "${r.plan?.customLabel}" · active=${r.plan?.isActive}\n`);

  const current = r.plan?.featureOverrides || {};
  const on = Object.entries(current).filter(([, v]) => v === true).map(([k]) => k);

  // Refuse if the store is not in the state this script was written against.
  const unexpected = on.filter((k) => !EXPECTED_EXISTING.includes(k) && !(k in TO_ADD));
  const absent = EXPECTED_EXISTING.filter((k) => !on.includes(k));
  if (unexpected.length || absent.length) {
    throw new Error(
      'featureOverrides is not the 7-feature set this script expects.\n'
      + (absent.length ? `  missing: ${absent.join(', ')}\n` : '')
      + (unexpected.length ? `  unexpected: ${unexpected.join(', ')}\n` : '')
      + '  Re-check before running — refusing rather than guessing.',
    );
  }

  console.log(`━━ keeping (${EXPECTED_EXISTING.length}) ━━`);
  console.log(`  ${EXPECTED_EXISTING.join(', ')}\n`);

  const adding = Object.keys(TO_ADD).filter((k) => current[k] !== true);
  console.log('━━ adding ━━');
  if (!adding.length) {
    console.log('  (none — both already on)');
  } else {
    for (const k of adding) console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${k.padEnd(13)} ${TO_ADD[k]}`);
  }

  if (APPLY && adding.length) {
    const next = { ...current };
    for (const k of adding) next[k] = true;
    await Restaurant.updateOne({ _id: RID }, { $set: { 'plan.featureOverrides': next } });
  }

  const after = APPLY
    ? Object.entries((await Restaurant.findById(RID).lean()).plan.featureOverrides).filter(([, v]) => v === true).length
    : on.length + adding.length;
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  features ${on.length} → ${after}${APPLY ? '' : ' (projected)'}`);
  console.log('  billing untouched — tier / customLabel / isActive / activatedAt /');
  console.log('  tableLimitOverride and the (unset) period dates are all left as-is.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
