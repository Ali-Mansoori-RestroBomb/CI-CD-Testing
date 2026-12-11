/**
 * Build the two unique indexes the server-side draft's correctness rests on.
 *
 * Production connects with `autoIndex: false` (config/db.js), and Mongoose's
 * `init()` honours that and skips the build silently. Both of these are the
 * guarantee itself, not an optimisation:
 *
 *  - **VoiceTurn** `(restaurantId, deviceId, turnId)` unique. `turnLog.begin`
 *    recognises a retry by catching the duplicate-key error from `create`.
 *    Without the index there is no error, every retry is treated as a fresh
 *    turn, and it is applied again — a doubled "char naan" is 8 naan, a doubled
 *    "punch kar do" is two orders. Gate 4 is "no wrong write" and it is the one
 *    gate with no fallback, so this cannot be left to autoIndex.
 *  - **VoiceDraft** `one_active_draft_per_device` (partial, `active: true`).
 *    Without it a device can hold two active drafts at once and the captain's
 *    order splits between them.
 *
 * Nothing warns when either is missing: the code keeps working and quietly does
 * the wrong thing. Idempotent, so it runs on every boot.
 */
export async function ensureVoiceIndexes({ VoiceTurn, VoiceDraft }) {
  await Promise.all([VoiceTurn.createIndexes(), VoiceDraft.createIndexes()]);
}
