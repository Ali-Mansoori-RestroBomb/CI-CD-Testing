/**
 * Build the unique indexes the B1 Chotu models' correctness rests on.
 *
 * Production connects with `autoIndex: false` (config/db.js), and Mongoose's
 * `init()` honours that and skips the build silently — so `createIndexes()`,
 * never `init()`. Each of these is the guarantee itself:
 *
 *  - **ChotuPrefs** `(restaurantId, staffId)` unique. `forUser` retries a racing
 *    first upsert on the duplicate-key error. Without the index there is no
 *    error, two rows exist for one person, and a manager's "stop" sits on the
 *    row the WhatsApp sender does not read — they keep getting messages.
 *  - **ChotuNote** `(restaurantId, staffId, businessDay, dedupeKey)` unique —
 *    the dedupe. Without it the same note goes out twice.
 *  - **ChotuDay** `(restaurantId, businessDay)` unique. Without it a day can
 *    have two docs, the 1-5 reply lands on one and the score reads the other.
 *
 * ChotuGoal's index is plain, built here only so every B1 model is covered.
 * Nothing warns when any is missing. Idempotent, so it runs on every boot.
 */
export async function ensureChotuIndexes({ ChotuNote, ChotuDay, ChotuPrefs, ChotuGoal }) {
  await Promise.all([
    ChotuNote.createIndexes(),
    ChotuDay.createIndexes(),
    ChotuPrefs.createIndexes(),
    ChotuGoal.createIndexes(),
  ]);
}
