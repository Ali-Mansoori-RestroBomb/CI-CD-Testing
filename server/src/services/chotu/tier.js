
import { getPlanFeatures, isSubscriptionActive } from '../../config/plans.js';

export const CHOTU_TIERS = ['off', 'light', 'full'];

export function chotuTier(restaurant, now = new Date()) {
  if (!restaurant?.flags?.chotuNotes) return 'off';

  if (restaurant?.settings?.smartFeatures?.chotuFull === false) {
    return 'light';
  }

  const trialEndsAt = restaurant?.plan?.chotuTrialEndsAt
    ? new Date(restaurant.plan.chotuTrialEndsAt)
    : null;

  const trialActive =
    trialEndsAt &&
    Number.isFinite(trialEndsAt.getTime()) &&
    now < trialEndsAt;

  const overrides = restaurant?.plan?.featureOverrides || {};
  const explicitChotuFull = Object.hasOwn(overrides, 'chotuFull');

  // Trial grants Full to plans without an explicit opt-out.
  const trialCanGrantFull = trialActive && overrides.chotuFull !== false;

  const restaurantForFeatureCheck = trialCanGrantFull
    ? {
        ...restaurant,
        plan: {
          ...restaurant.plan,
          featureOverrides: {
            ...overrides,
            chotuFull: true,
          },
        },
      }
    : restaurant;

  const features = getPlanFeatures(restaurantForFeatureCheck);

  // Older custom plans may have brainAsk but no stored chotuFull override.
  // An explicit chotuFull:false must always win.
  const wantsFull = features.chotuFull === true ||
    (!explicitChotuFull && features.brainAsk === true);

  if (!wantsFull) return 'light';

  // Trial entitlement works even before subscription activation.
  if (trialActive) return 'full';

  if (!isSubscriptionActive(restaurant)) return 'light';

  return 'full';
}
