/**
 * Staged rollout for any per-store feature flag (`Restaurant.flags.*`).
 *
 * House rule: a new feature ships OFF everywhere, is switched on for Sip & Kush
 * first, and reaches other stores one at a time once it has held up there. This
 * script is how that happens — and how you check where a flag currently stands.
 *
 *   node src/scripts/set-store-flag.js                                  # list flags + who has each
 *   node src/scripts/set-store-flag.js kotStationRouting                # who has this one
 *   node src/scripts/set-store-flag.js kotStationRouting on  "Sip & Ku" # dry run
 *   node src/scripts/set-store-flag.js kotStationRouting on  "Sip & Ku" --apply
 *   node src/scripts/set-store-flag.js kotStationRouting off "9 Teas"   --apply
 *
 * Store matching is a case-insensitive substring of the name, so "sip" is enough.
 * Nothing is written without --apply, and only stores whose value actually
 * differs are touched — a re-run after a partial rollout is a no-op.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const [flag, state, ...names] = argv.filter((a) => a !== '--apply');

/**
 * Every flag the schema declares — so a typo cannot silently create a new one.
 * `flags` is a nested object literal, not a subdocument, so Mongoose registers it
 * as the dotted paths `flags.x` rather than a child schema.
 */
const KNOWN = Object.keys(Restaurant.schema.paths)
  .filter((p) => p.startsWith('flags.'))
  .map((p) => p.slice('flags.'.length));

if (flag && !KNOWN.includes(flag)) {
  console.error(`Unknown flag "${flag}". Declared flags:\n  ${KNOWN.join('\n  ')}`);
  process.exit(1);
}
if (state && !['on', 'off'].includes(state)) {
  console.error(`State must be "on" or "off", got "${state}".`);
  process.exit(1);
}
if (state && !names.length) {
  console.error('Name at least one store. Refusing to flip a flag for every store at once.');
  process.exit(1);
}

const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);
const stores = await Restaurant.find({}, { name: 1, flags: 1 }).lean();
console.log(`db: ${mongoose.connection.name}   ${stores.length} stores   mode: ${apply ? 'APPLY' : 'dry run'}\n`);

const on = (r, f) => r.flags?.[f] === true;

// No flag named → the whole rollout board.
if (!flag) {
  for (const f of KNOWN) {
    const holders = stores.filter((r) => on(r, f)).map((r) => r.name);
    console.log(`${f.padEnd(22)} ${holders.length ? holders.join(', ') : '—'}`);
  }
  await mongoose.disconnect();
  process.exit(0);
}

// Flag named, no state → who has it today.
if (!state) {
  const holders = stores.filter((r) => on(r, flag));
  console.log(`${flag}: ${holders.length}/${stores.length} store(s)`);
  for (const r of holders) console.log(`  ON  ${r.name}`);
  await mongoose.disconnect();
  process.exit(0);
}

const want = state === 'on';
const keys = names.map((n) => n.trim().toLowerCase());
const targets = stores.filter((r) => keys.some((k) => String(r.name || '').toLowerCase().includes(k)));

if (!targets.length) {
  console.error(`No store matches ${names.map((n) => `"${n}"`).join(' or ')}.`);
  await mongoose.disconnect();
  process.exit(1);
}

let changed = 0;
for (const r of targets) {
  const was = on(r, flag);
  if (was === want) { console.log(`  =   ${r.name} — already ${state}`); continue; }
  if (apply) await Restaurant.updateOne({ _id: r._id }, { $set: { [`flags.${flag}`]: want } });
  changed += 1;
  console.log(`  ${want ? 'ON ' : 'OFF'} ${r.name} — was ${was ? 'on' : 'off'}`);
}

const holdersAfter = stores.filter((r) => (targets.includes(r) ? want : on(r, flag))).length;
console.log(`\n${changed} store(s) ${apply ? 'changed' : 'would change'}. ` +
  `${flag} would then be on for ${holdersAfter}/${stores.length}.`);
if (!apply) console.log('Dry run — nothing written. Re-run with --apply to commit.');

await mongoose.disconnect();
