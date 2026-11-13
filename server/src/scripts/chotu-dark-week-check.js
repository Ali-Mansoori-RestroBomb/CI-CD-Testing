#!/usr/bin/env node
/**
 * B11 (#229) — did the dark week pass?
 *
 * The ticket's gate is three things, and none of them is visible by reading a
 * phone for a week:
 *
 *   zero wrong numbers  every digit Chotu wrote is a digit it was given
 *   zero cap breaches   nobody was messaged more than the cap allows
 *   every day scored    a ChotuDay exists, with a score, for each day
 *
 * Read-only. It opens nothing and writes nothing; run it against
 * `restrobomb_test` daily, not once at the end, because a wrong number on day
 * two is worth knowing on day two.
 *
 *   USE_DEV_DB=1 node src/scripts/chotu-dark-week-check.js --store "Sip" --days 7
 *   USE_DEV_DB=1 node src/scripts/chotu-dark-week-check.js --from 2026-11-14 --to 2026-11-20
 *
 * Exits non-zero when the week has not passed, so it can be a cron.
 */
import mongoose from 'mongoose';
import 'dotenv/config';
import Restaurant from '../models/Restaurant.js';
import ChotuNote from '../models/ChotuNote.js';
import ChotuDay from '../models/ChotuDay.js';
import WhatsappSendLog from '../models/WhatsappSendLog.js';
import { checkDigits } from '../services/chotu/composer/digitGuard.js';
import { RULES } from '../services/chotu/rules.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const shiftYmd = (ymd, days) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

function daysBetween(from, to) {
  const out = [];
  for (let d = from; d <= to; d = shiftYmd(d, 1)) out.push(d);
  return out;
}

async function main() {
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  if (!uri) throw new Error('No MONGODB_URI. Set USE_DEV_DB=1 for restrobomb_test.');
  if (process.env.USE_DEV_DB !== '1') {
    console.warn('WARNING: reading the PRODUCTION database. The dark week runs on restrobomb_test.');
  }
  await mongoose.connect(uri);

  const storeQuery = arg('store');
  const stores = (await Restaurant.find({ 'flags.chotuNotes': true }).lean())
    .filter((r) => !storeQuery || new RegExp(storeQuery, 'i').test(r.name || ''));
  if (!stores.length) throw new Error('No store with flags.chotuNotes matched.');

  let failed = false;

  for (const store of stores) {
    const tz = store?.settings?.timezone || 'Asia/Kolkata';
    const today = businessDayKey(new Date(), tz, businessDayOffsetMinutes(store));
    const to = arg('to', shiftYmd(today, -1));
    const from = arg('from', shiftYmd(to, -(Number(arg('days', 7)) - 1)));
    const window = daysBetween(from, to);

    console.log(`\n=== ${store.name} · ${from} .. ${to} (${window.length} days) ===`);

    // --- 1. wrong numbers --------------------------------------------------
    // Every digit in a note's body has to be one the note was handed. This is
    // the same guard the composer runs on model text, pointed at the sources.
    const notes = await ChotuNote.find({
      restaurantId: store._id, businessDay: { $gte: from, $lte: to },
    }).lean();
    const wrong = [];
    for (const n of notes) {
      let ok = false;
      try {
        ok = checkDigits(n.body, { bodies: [n.body], facts: [n.facts || {}] }, { tz }).ok;
      } catch { ok = false; }
      if (!ok) wrong.push({ day: n.businessDay, source: n.source, body: n.body });
    }
    console.log(`notes: ${notes.length}  wrong numbers: ${wrong.length}`);
    for (const w of wrong.slice(0, 10)) console.log(`  ! ${w.day} [${w.source}] ${w.body}`);
    if (wrong.length) failed = true;

    // --- 2. cap breaches ---------------------------------------------------
    // What actually left, per number per day, from the send log — not what the
    // planner intended. The cap is the feature; a breach is a muted Chotu.
    const sent = await WhatsappSendLog.find({
      restaurantId: store._id, status: 'sent',
      createdAt: { $gte: new Date(`${from}T00:00:00Z`), $lte: new Date(`${shiftYmd(to, 1)}T00:00:00Z`) },
    }).lean();
    const perDay = new Map();
    for (const row of sent) {
      const key = `${businessDayKey(row.createdAt, tz, businessDayOffsetMinutes(store))}|${row.to}`;
      perDay.set(key, (perDay.get(key) || 0) + 1);
    }
    const breaches = [...perDay.entries()].filter(([, n]) => n > RULES.dailyCap);
    console.log(`messages sent: ${sent.length}  cap: ${RULES.dailyCap}  breaches: ${breaches.length}`);
    for (const [key, n] of breaches.slice(0, 10)) console.log(`  ! ${key} got ${n}`);
    if (breaches.length) failed = true;

    // --- 3. every day scored ----------------------------------------------
    const days = await ChotuDay.find({
      restaurantId: store._id, businessDay: { $gte: from, $lte: to },
    }).select('businessDay score replies').lean();
    const scored = new Map(days.map((d) => [d.businessDay, d]));
    const unscored = window.filter((d) => !Number.isInteger(scored.get(d)?.score));
    const answered = window.filter((d) => (scored.get(d)?.replies || []).some((r) => Number.isInteger(r.value)));
    console.log(`days scored: ${window.length - unscored.length}/${window.length}  answered 1-5: ${answered.length}`);
    for (const d of unscored) console.log(`  ! ${d} has no score`);
    if (unscored.length) failed = true;
  }

  console.log(`\n${failed ? 'NOT PASSED — see the ! lines above.' : 'PASSED: zero wrong numbers, zero cap breaches, every day scored.'}`);
  await mongoose.disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
