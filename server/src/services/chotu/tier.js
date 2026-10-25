/**
 * Chotu tier for one outlet: 'off' | 'light' | 'full'.
 *
 *   off   - Restaurant.flags.chotuNotes is not set.
 *   full  - flag on, subscription active, and the plan has `chotuFull`
 *           (which owners can still opt out of via settings.smartFeatures).
 *   light - flag on, anything else.
 *
 * `now` is unused today. B10 adds the first-30-day trial branch here, so the
 * signature is kept stable.
 */
import { hasPlanFeature, isSubscriptionActive } from '../../config/plans.js';

export const CHOTU_TIERS = ['off', 'light', 'full'];

export function chotuTier(restaurant, now = new Date()) {
  if (!restaurant?.flags?.chotuNotes) return 'off';
  if (isSubscriptionActive(restaurant) && hasPlanFeature(restaurant, 'chotuFull')) return 'full';
  return 'light';
}
