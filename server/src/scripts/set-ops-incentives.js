/**
 * Staged rollout for Ops incentives & penalties, one store at a time.
 *
 *   node src/scripts/set-ops-incentives.js "Sip & Ku" on                       # dry run
 *   node src/scripts/set-ops-incentives.js "Sip & Ku" on --apply
 *   node src/scripts/set-ops-incentives.js 64f0c0ffee0123456789abcd on --judge-from 2026-10-20 --apply
 *   node src/scripts/set-ops-incentives.js "Sip & Ku" off --apply
 *
 * Sets `flags.opsIncentives` and, turning ON, `settings.opsIncentives.judgeFrom`:
 * the first date the nightly close will judge. Turning ON from off sets it to
 * today (IST) even when an old one exists — otherwise the nightly close would
 * back-judge the days the switch was off; `--judge-from` overrides. Re-running
 * ON while already on keeps the existing value. Turning OFF clears only the
 * flag.
 *
 * Refuses to turn ON while `flags.ops` is not true: incentives judge the Ops
 * checklist, so turn Ops on first.
 *
 * Store matching: a 24-hex argument is an exact _id; anything else is a
 * case-insensitive substring of the name, and MORE THAN ONE match refuses and
 * writes nothing (unlike set-store-flag.js, this never flips several stores).
 * Nothing is written without --apply.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { todayYmd } from '../services/opsRecurrence.service.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const isRealYmd = (s) => {
  if (!YMD.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // rejects 2026-02-30
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {{ match: string, state: 'on'|'off', judgeFrom?: string, apply?: boolean, today?: string }} opts
 * @returns {Promise<{ applied: boolean, refused?: true, reason?: string,
 *   matches: {id: string, name: string}[], stores: object[], changed: number }>}
 */
export async function setOpsIncentives({ match, state, judgeFrom, apply = false, today } = {}) {
  if (!['on', 'off'].includes(state)) throw new Error(`State must be "on" or "off", got "${state}".`);
  if (!match || !String(match).trim()) throw new Error('Name a store (substring) or give its _id.');
  if (judgeFrom != null && !isRealYmd(judgeFrom)) {
    throw new Error(`--judge-from must be a real date as YYYY-MM-DD, got "${judgeFrom}".`);
  }
  if (judgeFrom != null && state === 'off') throw new Error('--judge-from only applies when turning on.');

  const key = String(match).trim();
  const found = /^[0-9a-fA-F]{24}$/.test(key)
    ? await Restaurant.find({ _id: key }, 'name flags.ops flags.opsIncentives settings.opsIncentives.judgeFrom').lean()
    : await Restaurant.find({ name: new RegExp(escapeRe(key), 'i') }, 'name flags.ops flags.opsIncentives settings.opsIncentives.judgeFrom').lean();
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
  const wasOn = r.flags?.opsIncentives === true;
  const before = r.settings?.opsIncentives?.judgeFrom ?? null;
  const want = state === 'on';
  if (want && r.flags?.ops !== true) {
    return {
      applied: false, refused: true, matches, stores: [], changed: 0,
      reason: `${r.name} has Ops switched off (flags.ops). Turn Ops on first; incentives judge its checklist.`,
    };
  }
  // From off, start judging today: an old judgeFrom would make the nightly
  // close back-judge every day the switch was off.
  const startFresh = today ?? todayYmd('Asia/Kolkata');
  const after = want ? (judgeFrom ?? (wasOn ? (before ?? startFresh) : startFresh)) : before;
  const changed = wasOn !== want || after !== before;

  if (apply && changed) {
    const $set = { 'flags.opsIncentives': want };
    if (want) $set['settings.opsIncentives.judgeFrom'] = after;
    await Restaurant.updateOne({ _id: r._id }, { $set });
  }

  return {
    applied: apply && changed,
    matches,
    stores: [{ id: String(r._id), name: r.name, wasOn, willBeOn: want, judgeFromBefore: before, judgeFromAfter: after }],
    changed: changed ? 1 : 0,
  };
}

/** CLI arguments. A trailing `--judge-from` with no date is an error, not "unset". */
export function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const jIdx = argv.indexOf('--judge-from');
  let judgeFrom;
  if (jIdx >= 0) {
    judgeFrom = argv[jIdx + 1];
    if (judgeFrom == null || judgeFrom.startsWith('--')) throw new Error('--judge-from needs a date as YYYY-MM-DD.');
  }
  const [match, state] = argv.filter((a, i) => !a.startsWith('--') && (jIdx < 0 || i !== jIdx + 1));
  return { match, state, judgeFrom, apply };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(1); }
  const { match, state, judgeFrom, apply } = args;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!match || !state) {
    console.error('Usage: node src/scripts/set-ops-incentives.js <store substring|_id> <on|off> [--judge-from YYYY-MM-DD] [--apply]');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);
  let code = 0;
  try {
    const out = await setOpsIncentives({ match, state, judgeFrom, apply });
    if (out.refused) {
      console.error(`REFUSED: ${out.reason}`);
      for (const m of out.matches) console.error(`  ${m.id}  ${m.name}`);
      code = 1;
    } else {
      const s = out.stores[0];
      console.log(`${s.name} (${s.id}): flag ${s.wasOn ? 'on' : 'off'} -> ${s.willBeOn ? 'on' : 'off'}, judgeFrom ${s.judgeFromBefore ?? '-'} -> ${s.judgeFromAfter ?? '-'}`);
      console.log(out.changed ? (apply ? '\nApplied.' : '\nDry run - nothing written. Re-run with --apply to commit.') : '\nAlready in that state - nothing to do.');
    }
  } catch (err) {
    console.error(err.message);
    code = 1;
  }
  await mongoose.disconnect();
  process.exit(code);
}
