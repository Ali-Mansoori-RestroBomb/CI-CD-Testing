/**
 * Chotu tier for one outlet: 'off' | 'light' | 'full'.
 *
 *   off   - Restaurant.flags.chotuNotes is not set.
 *   full  - flag on, subscription active, and the plan has `chotuFull`
 *           (which owners can still opt out of via settings.smartFeatures).
 *   light - flag on, anything else.
 *
 * Why `brainAsk` is a fallback: custom-tier stores onboarded from a segment
 * template (cafe_growth, qsr_pro, ...) have `plan.featureOverrides` copied at
 * onboarding time, before `chotuFull` existed. The custom base is all-false, so
 * those stores would read `light` despite being on a Growth-equivalent plan.
 * `chotuFull` is defined to equal `brainAsk`, so when the overrides carry no
 * explicit `chotuFull` key we fall back to `brainAsk`. An explicit key always
 * wins, and so does the owner's smartFeatures opt-out.
 *
 * `now` is unused today. B10 adds the first-30-day trial branch here, so the
 * signature is kept stable.
 */
import { getPlanFeatures, isSubscriptionActive } from '../../config/plans.js';

export const CHOTU_TIERS = ['off', 'light', 'full'];

export function chotuTier(restaurant, now = new Date()) {
  if (!restaurant?.flags?.chotuNotes) return 'off';
  if (!isSubscriptionActive(restaurant)) return 'light';
  if (restaurant?.settings?.smartFeatures?.chotuFull === false) return 'light';
  const f = getPlanFeatures(restaurant);
  const explicit = Object.prototype.hasOwnProperty.call(restaurant?.plan?.featureOverrides || {}, 'chotuFull');
  const wantsFull = explicit ? f.chotuFull === true : (f.chotuFull === true || f.brainAsk === true);
  return wantsFull ? 'full' : 'light';
}
