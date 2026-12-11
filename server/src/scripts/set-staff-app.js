/**
 * Staged rollout for the staff phone app, one store at a time.
 *
 *   node src/scripts/set-staff-app.js "Sip & Ku" on                  # dry run
 *   node src/scripts/set-staff-app.js "Sip & Ku" on --apply
 *   node src/scripts/set-staff-app.js 64f0c0ffee0123456789abcd off --apply
 *
 * Sets `flags.staffApp` only. Refuses to turn ON while `flags.hrms` is not
 * true: the app reads and writes the HR register, so the HR flag comes first
 * (the app routes also sit behind `requireHrFlag`, so ON without it would just
 * 404 every screen but /me). Turning OFF is always allowed.
 *
 * Store matching: a 24-hex argument is an exact _id; anything else is a
 * case-insensitive substring of the name, and MORE THAN ONE match refuses and
 * writes nothing (unlike set-store-flag.js, this never flips several stores).
 * Nothing is written without --apply.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROJECTION = 'name flags.hrms flags.staffApp';

/**
 * @param {{ match: string, state: 'on'|'off', apply?: boolean }} opts
 * @returns {Promise<{ applied: boolean, refused?: true, reason?: string,
 *   matches: {id: string, name: string}[], stores: object[], changed: number }>}
 */
export async function setStaffApp({ match, state, apply = false } = {}) {
  if (!['on', 'off'].includes(state)) throw new Error(`State must be "on" or "off", got "${state}".`);
  if (!match || !String(match).trim()) throw new Error('Name a store (substring) or give its _id.');

  const key = String(match).trim();
  const found = /^[0-9a-fA-F]{24}$/.test(key)
    ? await Restaurant.find({ _id: key }, PROJECTION).lean()
    : await Restaurant.find({ name: new RegExp(escapeRe(key), 'i') }, PROJECTION).lean();
  const matches = found.map((r) => ({ id: String(r._id), name: r.name }));

  if (found.length !== 1) {
    return {
      applied: false, refused: true, matches, stores: [], changed: 0,
      reason: found.length === 0
        ? `No store matches "${key}".`
        : `"${key}" matches ${found.length} stores; refusing to guess. Re-run with the exact _id of one.`,
    };
  }

  const r = found[0];
  const wasOn = r.flags?.staffApp === true;
  const want = state === 'on';
  if (want && r.flags?.hrms !== true) {
    return {
      applied: false, refused: true, matches, stores: [], changed: 0,
      reason: `${r.name} has HR switched off (flags.hrms). Turn HR on first; the staff app writes to its register.`,
    };
  }
  const changed = wasOn !== want;
  if (apply && changed) await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.staffApp': want } });

  return {
    applied: apply && changed,
    matches,
    stores: [{ id: String(r._id), name: r.name, wasOn, willBeOn: want }],
    changed: changed ? 1 : 0,
  };
}

/** CLI arguments: `<match> <on|off> [--apply]`. */
export function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const [match, state] = argv.filter((a) => !a.startsWith('--'));
  return { match, state, apply };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { match, state, apply } = parseArgs(process.argv.slice(2));
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!match || !state) {
    console.error('Usage: node src/scripts/set-staff-app.js <store substring|_id> <on|off> [--apply]');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);
  let code = 0;
  try {
    const out = await setStaffApp({ match, state, apply });
    if (out.refused) {
      console.error(`REFUSED: ${out.reason}`);
      for (const m of out.matches) console.error(`  ${m.id}  ${m.name}`);
      code = 1;
    } else {
      const s = out.stores[0];
      console.log(`${s.name} (${s.id}): staffApp ${s.wasOn ? 'on' : 'off'} -> ${s.willBeOn ? 'on' : 'off'}`);
      console.log(out.changed ? (apply ? '\nApplied.' : '\nDry run - nothing written. Re-run with --apply to commit.') : '\nAlready in that state - nothing to do.');
    }
  } catch (err) {
    console.error(err.message);
    code = 1;
  }
  await mongoose.disconnect();
  process.exit(code);
}
