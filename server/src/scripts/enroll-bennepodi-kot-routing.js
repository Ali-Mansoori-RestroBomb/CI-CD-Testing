/**
 * Benne Podi — enrol in KOT station routing (#30).
 *
 * The outlet already had `settings.kot.enabled`, three stations and an Android
 * print agent that has registered five printer keys:
 *   ["bill","kot","kot-main-course","kot-desserts","kot-beverages"]
 * What was missing was everything that makes routing actually fire.
 *
 * THREE THINGS WERE WRONG, and the flag alone fixes none of them:
 *
 * 1. No station had a `printerKey`. splitKotByPrinter() short-circuits to a
 *    single default ticket when none does — "every store that has not opted in
 *    must be completely unaffected" — so routing was inert regardless of the
 *    flag. Each station is now pointed at the key its agent already registered.
 *
 * 2. The stations overlapped: Desserts and Beverages BOTH claimed courses
 *    [4,5]. stationForItem() takes the FIRST match, so Beverages was dead —
 *    every course-5 line went to Desserts. De-overlapped to 1-3 / 4 / 5.
 *
 * 3. Courses cannot route this menu at all. 41 of the 43 dishes are
 *    courseOrder 5, so a course-only split sent dosas, idlis, rice and coffee
 *    all to one station. This is exactly the case kotRouting.js calls out:
 *    "most cafe dishes are course 5, so a course-only station cannot tell a
 *    latte from a sandwich". Routing is therefore driven by CATEGORY, which
 *    takes precedence over course in stationForItem().
 *
 * Courses stay on as a fallback for any category added later that nobody has
 * claimed yet. Note the underlying oddity this exposes: nearly the whole food
 * menu is stored as course 5 (Beverages). That is worth correcting separately —
 * it also drives KDS wave ordering — but is out of scope here.
 *
 *   node src/scripts/enroll-bennepodi-kot-routing.js            # DRY RUN
 *   node src/scripts/enroll-bennepodi-kot-routing.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { stationForItem, splitKotByPrinter } from '../utils/kotRouting.js';

const APPLY = process.argv.includes('--apply');
/**
 * Two-phase on purpose. `flags.kotStationRouting` only unlocks the owner's
 * settings UI — the server never reads it. What actually turns routing ON is a
 * station having a `printerKey`, because splitKotByPrinter() short-circuits to
 * one ticket while none does.
 *
 * So the printerKeys are withheld until --go-live. Category routing needs the
 * server build carrying f6902566, which only reached origin/main today; on the
 * older course-only build these categories are ignored and the course fallback
 * would send all 41 food items to the BEVERAGES printer. Phase 1 stages the
 * config harmlessly; phase 2 is a one-liner once prod is running the new build.
 */
const GO_LIVE = process.argv.includes('--go-live');
const RID = '6a5efe7f43c533e4e5ea128d';

/** name -> printer key the agent already registers, plus what the station cooks. */
const STATIONS = [
  {
    name: 'Main Course', printerKey: 'kot-main-course', chefCount: 3, courseOrders: [1, 2, 3],
    categories: ['Bengaluru Special', 'Davanagere Special', 'Idli & Tiffin', 'Rice Special', 'Set Dose'],
  },
  {
    name: 'Desserts', printerKey: 'kot-desserts', chefCount: 1, courseOrders: [4],
    categories: ['Ice Cream', 'Sweets'],
  },
  {
    name: 'Beverages', printerKey: 'kot-beverages', chefCount: 1, courseOrders: [5],
    categories: ['Kaapi & Beverages'],
  },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);
  if (r.settings?.kot?.enabled !== true) throw new Error('settings.kot.enabled is not true — enable KOT before routing it');

  // Every key we point a station at must be one the agent actually registers,
  // or those lines vanish instead of printing.
  const registered = new Set((r.printAgents || []).flatMap((a) => a.printerKeys || []));
  console.log(`agent keys registered: ${[...registered].join(', ') || '(none)'}`);
  const missing = STATIONS.map((s) => s.printerKey).filter((k) => !registered.has(k));
  if (missing.length) throw new Error(`agent does not register: ${missing.join(', ')} — pair/configure the printer first`);
  console.log('  ✓ every station printerKey is one the agent registers\n');

  // Every category on the live menu must be claimed, or it silently falls back
  // to the course rule — which on this menu means the wrong station.
  const items = await MenuItem.find({ restaurantId: RID }).lean();
  const liveCats = [...new Set(items.map((i) => i.category))];
  const claimed = new Set(STATIONS.flatMap((s) => s.categories));
  const unclaimed = liveCats.filter((c) => !claimed.has(c));
  const phantom = [...claimed].filter((c) => !liveCats.includes(c));
  console.log('━━ category cover ━━');
  console.log(`  live categories: ${liveCats.length} · claimed: ${claimed.size}`);
  if (unclaimed.length) console.log(`  \x1b[31mUNCLAIMED (would fall back to course): ${unclaimed.join(', ')}\x1b[0m`);
  if (phantom.length) console.log(`  \x1b[33mclaimed but not on the menu: ${phantom.join(', ')}\x1b[0m`);
  if (!unclaimed.length && !phantom.length) console.log('  ✓ every live category is claimed by exactly one station');

  // Simulate the real split before writing anything.
  console.log('\n━━ routing simulation (real stationForItem + splitKotByPrinter) ━━');
  const kotItems = items.map((i) => ({
    menuItemId: i._id, category: i.category, stationName: i.stationName,
    courseOrder: i.courseOrder, name: i.name,
  }));
  const groups = splitKotByPrinter(kotItems, STATIONS);
  for (const g of groups) {
    console.log(`  ${String(g.printerKey).padEnd(18)} ${String(g.items.length).padStart(3)} items   station=${g.stationName ?? '(default ticket)'}`);
  }
  const byCat = {};
  for (const it of kotItems) {
    const st = stationForItem(it, STATIONS);
    (byCat[it.category] ||= { n: 0, st: st?.name ?? 'UNROUTED' }).n++;
  }
  console.log('');
  for (const [c, v] of Object.entries(byCat).sort()) console.log(`      ${c.padEnd(24)} ${String(v.n).padStart(3)} -> ${v.st}`);
  const stray = groups.find((g) => g.printerKey === 'kot');
  if (stray) console.log(`\n  \x1b[31m⚠ ${stray.items.length} item(s) still land on the default ticket\x1b[0m`);

  // Write
  console.log('\n━━ writing ━━');
  const before = (r.settings?.kitchen?.stations || []).map((s) => `${s.name}[${(s.courseOrders || []).join(',')}]${s.printerKey ? '->' + s.printerKey : ''}`);
  console.log(`  before: ${before.join('  ')}`);
  console.log(`  after : ${STATIONS.map((s) => `${s.name}[${s.courseOrders.join(',')}]${GO_LIVE ? '->' + s.printerKey : ''} +${s.categories.length}cat`).join('  ')}`);
  console.log(`  phase : ${GO_LIVE ? '\x1b[31mGO-LIVE — printerKeys written, tickets start splitting\x1b[0m' : 'stage only — printerKeys withheld, kitchen unaffected'}`);
  console.log(`  flags.kotStationRouting: ${r.flags?.kotStationRouting ?? 'unset'} -> true`);
  if (APPLY) {
    const stations = GO_LIVE ? STATIONS : STATIONS.map(({ printerKey, ...s }) => s);
    await Restaurant.updateOne({ _id: RID }, {
      $set: {
        'settings.kitchen.stations': stations,
        flags: { ...(r.flags || {}), kotStationRouting: true },
      },
    });
    console.log(`  ✓ written (${GO_LIVE ? 'WITH printerKeys — routing is LIVE' : 'without printerKeys — routing still inert'})`);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (!GO_LIVE) {
    console.log('  Phase 1 of 2. Routing is staged but INERT — no station has a printerKey,');
    console.log('  so splitKotByPrinter still emits one ticket and the kitchen sees no change.');
    console.log('  Once prod runs a server build containing f6902566, go live with:');
    console.log('      node src/scripts/enroll-bennepodi-kot-routing.js --apply --go-live');
  } else {
    console.log('  Routing is LIVE. Verify the next order prints three tickets:');
    console.log('      kot-main-course (29) · kot-beverages (10) · kot-desserts (4)');
  }
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
