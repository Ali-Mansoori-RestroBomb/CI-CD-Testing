import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Restaurant from '../models/Restaurant.js';

/**
 * Shared plumbing for the Phase 1 backfills (backfill-ingredient-gst.js,
 * backfill-supplier-items.js), per the spec §13 release checklist: validated
 * CLI args, per-outlet counts, and a rollback snapshot before any --apply write.
 */

/** Default snapshot dir: server/backfill-snapshots (git-ignored). */
export const DEFAULT_SNAPSHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backfill-snapshots');

/**
 * `[--apply] [--dry-run] [--restaurant <id> | --restaurant=<id>]`. Throws (the
 * CLI prints it and exits 1) on any other argument, on a --restaurant with no
 * value / another flag as its value / a non-ObjectId, and on --restaurant given
 * twice — a typo must never widen a run to every restaurant.
 */
export function parseArgs(argv) {
  let apply = false;
  let restaurantId = null;
  let seen = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') { apply = true; continue; }
    if (a === '--dry-run') continue; // the default; accepted so a cautious operator can say it
    let v;
    if (a === '--restaurant') { v = argv[i + 1]; i += 1; }
    else if (a.startsWith('--restaurant=')) v = a.slice('--restaurant='.length);
    else throw new Error(`Unknown argument "${a}" — expected [--apply] [--restaurant <id>]`);
    if (seen) throw new Error('--restaurant given more than once');
    seen = true;
    if (v === undefined || v === '' || v.startsWith('--')) throw new Error('--restaurant needs a restaurant id');
    if (!/^[0-9a-fA-F]{24}$/.test(v)) throw new Error(`"${v}" is not a valid restaurant id`);
    restaurantId = v;
  }
  return { apply, restaurantId };
}

/** Map of restaurantId → count, turned into [{ restaurantId, name, count }] with names from one query. */
export async function byRestaurant(counts) {
  const ids = [...counts.keys()];
  const docs = ids.length ? await Restaurant.find({ _id: { $in: ids } }).select('name').lean() : [];
  const names = new Map(docs.map((d) => [String(d._id), d.name]));
  return ids.map((id) => ({ restaurantId: id, name: names.get(id) ?? null, count: counts.get(id) }))
    .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)));
}

/** Write `{ script, createdAt, rows }` to <dir>/<script>-<ISO timestamp>.json; returns the path. */
export function writeSnapshot(dir, script, rows) {
  fs.mkdirSync(dir, { recursive: true });
  const createdAt = new Date().toISOString();
  // Colons are not portable in file names; the ISO timestamp keeps its order.
  const file = path.join(dir, `${script}-${createdAt.replace(/:/g, '-')}.json`);
  fs.writeFileSync(file, `${JSON.stringify({ script, createdAt, rows }, null, 2)}\n`);
  return file;
}

export function printByRestaurant(rows, verb) {
  for (const r of rows) console.log(`  ${r.name ?? '(unknown restaurant)'} (${r.restaurantId}): ${verb} ${r.count}`);
}
