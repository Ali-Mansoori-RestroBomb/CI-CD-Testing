/**
 * Where each service area's BILL prints — `settings.serviceAreas[].billPrinterKey`.
 *
 * Sends every area's bill to one printer (a central cash counter), or shows what
 * each area does today. KOT routing is untouched: kitchen tickets follow
 * `kotFallbackKey` / `kotCopyKeys`, which this never reads or writes.
 *
 * Read live at print time (areaPrintersFor → queuePrintJob), so a change here
 * applies to the very next settle — no logout, no redeploy.
 *
 * Covers all three bill-shaped prints, since they share the key: the settle
 * invoice, a re-printed receipt, and the token slip. There is deliberately no
 * way to split them — one area, one bill printer.
 *
 *   node src/scripts/set-area-bill-printer.js "Jalaram Kathiyawadi"
 *   node src/scripts/set-area-bill-printer.js "Jalaram Kathiyawadi" area-main-counter
 *   node src/scripts/set-area-bill-printer.js "Jalaram Kathiyawadi" area-main-counter --apply
 *   ... --except "Sweet shop"      # leave an area on its own printer
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const exceptIdx = argv.indexOf('--except');
const EXCEPT = exceptIdx !== -1 ? (argv[exceptIdx + 1] || '') : null;
// Guard the -1 case: without it `exceptIdx + 1` is 0 and this drops argv[0],
// i.e. the restaurant name, whenever --except is not given.
const exceptValueIdx = exceptIdx === -1 ? -1 : exceptIdx + 1;
const positional = argv.filter((a, i) => !a.startsWith('--') && i !== exceptValueIdx);
const [nameArg, targetKey] = positional;

if (!nameArg) {
  console.error('Usage: node src/scripts/set-area-bill-printer.js "<restaurant>" [printerKey] [--except "Area"] [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const Restaurant = (await import('../models/Restaurant.js')).default;

const matches = await Restaurant.find({ name: new RegExp(nameArg, 'i') })
  .select('name settings.serviceAreas flags.areaPrinterRouting printAgents.printerKeys').lean();
if (matches.length !== 1) {
  console.error(matches.length ? `Ambiguous — ${matches.length} outlets match "${nameArg}":` : `No outlet matches "${nameArg}".`);
  for (const m of matches) console.error(`  - ${m.name}`);
  await mongoose.disconnect();
  process.exit(1);
}
const r = matches[0];
const areas = r.settings?.serviceAreas || [];

console.log(`${r.name}`);
console.log(`  areaPrinterRouting: ${r.flags?.areaPrinterRouting === true ? 'on' : 'OFF — bills all go to the global "bill" printer, areas are moot'}`);
const pad = Math.max(...areas.map((a) => String(a.name).length), 6);
console.log(`\n  ${'area'.padEnd(pad)}  bill printer now        →  after`);
console.log(`  ${'─'.repeat(pad + 44)}`);

const plan = [];
for (const a of areas) {
  const skip = EXCEPT && a.name === EXCEPT;
  const next = !targetKey || skip ? a.billPrinterKey : targetKey;
  const changed = next !== a.billPrinterKey;
  console.log(`  ${String(a.name).padEnd(pad)}  ${String(a.billPrinterKey || '(unset)').padEnd(22)}  ${changed ? '→  ' + next : skip ? '   (left alone)' : '   unchanged'}`);
  if (changed) plan.push({ name: a.name, from: a.billPrinterKey, to: next });
}

if (!targetKey) {
  console.log('\nNo printer key given — showing current routing only.');
  await mongoose.disconnect();
  process.exit(0);
}

// The agent must actually claim the key, or the job falls back to a default printer.
const claimed = new Set((r.printAgents || []).flatMap((a) => a.printerKeys || []));
if (claimed.size && !claimed.has(targetKey)) {
  console.error(`\nRefusing: no paired agent claims "${targetKey}".`);
  console.error(`Keys the agent handles: ${[...claimed].join(', ')}`);
  await mongoose.disconnect();
  process.exit(1);
}

if (!plan.length) {
  console.log('\nAlready routed that way — nothing to change.');
  await mongoose.disconnect();
  process.exit(0);
}
console.log(`\n${plan.length} area(s) would change. KOT routing is NOT touched.`);

if (!APPLY) {
  console.log('Nothing written. Re-run with --apply to make the change.');
  await mongoose.disconnect();
  process.exit(0);
}

const next = areas.map((a) => (plan.some((p) => p.name === a.name) ? { ...a, billPrinterKey: targetKey } : a));
await Restaurant.updateOne({ _id: r._id }, { $set: { 'settings.serviceAreas': next } });

const after = await Restaurant.findById(r._id).select('settings.serviceAreas').lean();
console.log('\nVerified:');
for (const a of after.settings.serviceAreas) console.log(`  ${String(a.name).padEnd(pad)}  → ${a.billPrinterKey}`);
console.log('\nApplied. Takes effect on the next settle — no restart needed.');

await mongoose.disconnect();
