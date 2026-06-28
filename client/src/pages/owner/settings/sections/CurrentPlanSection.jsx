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
        <span className="font-medium">{planName}</span>
        {isInactive && (
          <span className="ml-1 text-slate-400">(inactive)</span>
        )}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Contact support to upgrade, downgrade, or change your plan.
      </p>
    </div>
  );
}
