/**
 * CurrentPlanSection — display the restaurant's current subscription plan.
 *
 * Source: original SettingsPage.jsx ~1225+ (final Card before closing)
 * Gate: none (always visible under Account & plan category).
 *
 * Props: { restaurant }
 *   Read-only — no save or API calls.
 *
 * ui-ux-pro-max guidance:
 *   - Semantic colour tokens (slate text) (color-semantic, Priority 6)
 *   - Weight hierarchy: plan name semi-bold, status muted (weight-hierarchy, Priority 6)
 *   - No emoji (no-emoji-icons, Priority 4)
 */
import { getSegmentPlanName } from '../../../../config/plans.js';

export default function CurrentPlanSection({ restaurant }) {
  const planName = restaurant ? getSegmentPlanName(restaurant) : 'Unknown';
  const isInactive = restaurant?.plan?.isActive === false;

  return (
    <div>
      <p className="text-sm text-slate-700">
        {planName}
        {isInactive && (
          <span className="ml-1 text-slate-400">(inactive)</span>
        )}
      </p>
    </div>
  );
}
