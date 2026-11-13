/**
 * B9 (#219-#227) — the note sources, and the one thing that writes them.
 *
 * A source does not touch the database. It is handed the outlet and the day
 * and returns note SPECS; the runner writes them, deduplicates them and keeps
 * one source's failure off every other source. That split is why a source can
 * be read, reviewed and tested as a question about the shop ("did seven
 * parties walk away?") instead of as a Mongo write.
 *
 * Everything a source emits is a ChotuNote (C6), so it reaches the notebook,
 * the strip, the mark and WhatsApp with no further work — and goes nowhere at
 * all for a store whose flag is off, because the slot never runs.
 *
 * Idempotent by construction. Every spec carries a `dedupeKey`, the unique
 * index is (restaurantId, staffId, businessDay, dedupeKey), and a duplicate is
 * swallowed — so a retried slot, a double tick or a crashed run re-writes
 * nothing. The sweep runs every 15 minutes; without that, a stock alert would
 * arrive four times an hour.
 */
import ChotuNote from '../../../models/ChotuNote.js';

const TAG = '[chotu-source]';

/** 'full' sees everything; 'light' is the owner's morning and night only. */
const TIER_RANK = Object.freeze({ off: 0, light: 1, full: 2 });

const errText = (e) => e?.message || String(e);

/**
 * @param {object} ctx  { slot, restaurant, businessDay, tier, now }
 * @param {{ sources?: object[], log?: Function }} deps
 * @returns {Promise<{ written: number, duplicate: number, failed: Array<{key: string, error: string}> }>}
 */
export async function runSources(ctx, { sources, log = console.log } = {}) {
  const { slot, restaurant, businessDay, tier, now } = ctx;
  const list = sources || (await import('./index.js')).SOURCES;
  let written = 0;
  let duplicate = 0;
  const failed = [];

  for (const source of list) {
    if (!source.slots.includes(slot)) continue;
    if (TIER_RANK[tier] < TIER_RANK[source.minTier || 'full']) continue;
    let specs;
    try {
      specs = await source.collect({ restaurant, businessDay, now, slot });
    } catch (e) {
      // One source that cannot read its data must not cost the others their
      // slot — a broken walk-away query would otherwise silence the morning.
      failed.push({ key: source.key, error: errText(e) });
      log(TAG, JSON.stringify({ restaurantId: String(restaurant._id), source: source.key, error: errText(e) }));
      continue;
    }
    for (const spec of specs || []) {
      try {
        await ChotuNote.create({
          restaurantId: restaurant._id,
          staffId: spec.staffId || restaurant._id,
          role: spec.role || 'owner',
          kind: spec.kind,
          topic: spec.topic,
          source: source.key,
          severity: spec.severity || 'info',
          title: spec.title || '',
          body: spec.body,
          lang: spec.lang || 'hinglish',
          facts: spec.facts || {},
          screen: spec.screen ?? null,
          refType: spec.refType ?? null,
          refId: spec.refId ?? null,
          deepLink: spec.deepLink ?? null,
          businessDay,
          dedupeKey: spec.dedupeKey,
        });
        written += 1;
      } catch (e) {
        if (e?.code === 11000) { duplicate += 1; continue; } // already written this day
        failed.push({ key: source.key, error: errText(e) });
        log(TAG, JSON.stringify({ restaurantId: String(restaurant._id), source: source.key, error: errText(e) }));
      }
    }
  }

  if (written || failed.length) {
    log(TAG, JSON.stringify({ restaurantId: String(restaurant._id), slot, businessDay, written, duplicate, failed: failed.length }));
  }
  return { written, duplicate, failed };
}
