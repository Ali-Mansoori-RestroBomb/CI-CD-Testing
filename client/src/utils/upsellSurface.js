import { hasPlanFeature } from '../config/plans.js';

/**
 * Where an upsell can show. Settings → Upsell has ONE main switch
 * (`settings.upsell.enabled`) and one switch per place under it
 * (`settings.upsell.surfaces[place]`, default on). Both must be on, and the plan
 * must include `upsell`.
 *
 * Mirror of server/src/utils/upsellSurface.js — change both together.
 */
export const UPSELL_SURFACES = ['pwa', 'kiosk', 'fastPos', 'flashPos'];

export function upsellOn(restaurant, surface) {
  if (!hasPlanFeature(restaurant, 'upsell')) return false;
  const u = restaurant?.settings?.upsell;
  if (u?.enabled !== true) return false;
  if (!surface || !UPSELL_SURFACES.includes(surface)) return true;
  return u?.surfaces?.[surface] !== false;
}
