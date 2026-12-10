/**
 * Whether a notification should make a sound on THIS session (#2, Bestie Toastie).
 *
 * Several staff IDs sign in on separate devices against one restaurant, and every
 * session receives every alert. The person who just punched an order does not
 * need a beep telling them what they did a half-second ago — but the kitchen
 * display very much does.
 * jjj
 * So the notification is always shown visually; only the tone is suppressed, and
 * only on the session whose user placed it.
 *
 * Extracted as a pure function because the alternative — burying the comparison
 * inside the socket handler — is untestable without mounting the whole hook.
 *
 * @param {object} doc notification document (needs .meta.placedByUserId)
 * @param {{ userId?: string|null, typeConfig?: object, muteAll?: boolean, deviceMuted?: boolean }} ctx
 * @returns {boolean}
 */
export function shouldPlayAlertTone(doc, ctx = {}) {
  const { userId, typeConfig, muteAll, deviceMuted } = ctx;

  if (muteAll || deviceMuted) return false;
  if (typeConfig?.sound === false) return false;

  const placedBy = doc?.meta?.placedByUserId;
  // No attribution (customer PWA order) or no signed-in id → always beep.
  // Falling silent everywhere would be a worse failure than one redundant beep.
  if (placedBy == null || userId == null) return true;

  // One side is a Mongo ObjectId, the other a string from the auth store.
  return String(placedBy) !== String(userId);
}
