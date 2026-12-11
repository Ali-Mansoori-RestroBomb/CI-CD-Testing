/**
 * Contract C2 — which lines are bundled into the APK, and proof they are current.
 *
 * A `device` line is a fixed phrase rendered ONCE with Bulbul and shipped inside
 * the app: free at the point of use, instant, and it still works when the kitchen
 * wifi drops. The consequence is a calendar one — **a line named after the clips
 * are rendered cannot be in that build** — and a correctness one: the wording in
 * `lines.js` and the audio on the phone can drift apart silently, and the only
 * symptom is Chotu saying last month's sentence in someone's ear forever.
 *
 * So the set is derived here, from `LINES`, rather than listed by hand anywhere,
 * and `lineTextHash` is what the render script records and the test compares.
 *
 * Inventory: docs/superpowers/specs/2026-10-15-chotu-device-line-inventory.md
 */
import { createHash } from 'node:crypto';
import { LINES } from './lines.js';

/** Where the bundled clips live, relative to the repo root. */
export const ASSETS_DIR = 'chotu-android/app/src/main/assets/lines';

/**
 * A line is bundled when `device` is true, and also when it is a FUNCTION: such a
 * line is conditionally bundled (`ask_item_ready` names the dishes when it knows
 * them and falls back to the clip when it does not), so the clip must exist.
 */
export function isBundled(def) {
  return typeof def?.device === 'function' ? true : !!def?.device;
}

/** @returns {string[]} every lineId that needs a bundled clip, in registry order. */
export function deviceLineIds() {
  return Object.keys(LINES).filter((id) => isBundled(LINES[id]));
}

/**
 * The exact words a clip was rendered from. Rendered with no params, which is the
 * fallback wording — the same call the render script makes.
 */
export function lineText(lineId) {
  const def = LINES[lineId];
  if (!def) throw new Error(`unknown line: ${lineId}`);
  return def.text({});
}

/** @returns {string} sha256 of the rendered wording, for the drift guard. */
export function lineTextHash(lineId) {
  return createHash('sha256').update(lineText(lineId), 'utf8').digest('hex');
}
