import { hasPlanFeature } from '../config/plans.js';

/**
 * Where an upsell can show. Settings → Upsell has ONE main switch
 * (`settings.upsell.enabled`) and one switch per place under it
 * (`settings.upsell.surfaces[place]`, default on). Both must be on, and the plan
 * must include `upsell`.
 *
 *   pwa      — customer QR app: cart pairings, checkout suggestions, size nudge
 *   kiosk    — kiosk checkout suggestions
 *   fastPos  — Fast POS (spot map / counter order screen): strip + "Goes well with"
 *   flashPos — Flash and Super Flash POS: strip + "Goes well with"
 *
 * Mirrored in client/src/utils/upsellSurface.js — change both together.
 */
export const UPSELL_SURFACES = ['pwa', 'kiosk', 'fastPos', 'flashPos'];

/** `restaurant` needs plan, settings.smartFeatures and settings.upsell. No `surface` = main switch only. */
export function upsellOn(restaurant, surface) {
  if (!hasPlanFeature(restaurant, 'upsell')) return false;
  const u = restaurant?.settings?.upsell;
  if (u?.enabled !== true) return false;
  if (!surface || !UPSELL_SURFACES.includes(surface)) return true;
  return u?.surfaces?.[surface] !== false;
}
