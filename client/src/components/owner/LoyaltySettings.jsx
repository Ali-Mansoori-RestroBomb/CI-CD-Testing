import { useState } from 'react';
import { hasPlanFeature } from '../../config/plans.js';

/**
 * LoyaltySettings — owner controls for the loyalty points program.
 *
 * Props:
 *   restaurant  — the full restaurant object (reads plan + settings.loyalty)
 *   onSave(payload) — called with { loyalty: { enabled, earnPointsPer100,
 *                     redeemValuePerPoint, minRedeemPoints } } on Save click.
 *                     The parent (SettingsPage) performs the PATCH and refetch.
 */
export default function LoyaltySettings({ restaurant, onSave }) {
  const loyalty = restaurant?.settings?.loyalty ?? {};

  const [enabled, setEnabled] = useState(loyalty.enabled === true);
  const [earnPointsPer100, setEarnPointsPer100] = useState(
    loyalty.earnPointsPer100 != null ? loyalty.earnPointsPer100 : 10
  );
  const [redeemValuePerPoint, setRedeemValuePerPoint] = useState(
    loyalty.redeemValuePerPoint != null ? loyalty.redeemValuePerPoint : 0.1
  );
  const [minRedeemPoints, setMinRedeemPoints] = useState(
    loyalty.minRedeemPoints != null ? loyalty.minRedeemPoints : 100
  );
  const [saving, setSaving] = useState(false);

  // Plan gate — loyaltyProgram feature key
  if (!hasPlanFeature(restaurant, 'loyaltyProgram')) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex items-start gap-3">
          {/* Info icon — inline SVG, no emoji */}
          <svg
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-500"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z"
              clipRule="evenodd"
            />
          </svg>
          <div>
            <p className="text-sm font-medium text-amber-800">
              Loyalty program is not included in your current plan.
            </p>
            <p className="mt-0.5 text-sm text-amber-700">
              Upgrade to a plan that includes the loyalty feature to configure points, redemption rates, and rewards for your customers.
            </p>
          </div>
        </div>
      </div>
    );
  }

  function handleSave() {
    setSaving(true);
    try {
      onSave?.({
        loyalty: {
          enabled,
          earnPointsPer100: Number(earnPointsPer100),
          redeemValuePerPoint: Number(redeemValuePerPoint),
          minRedeemPoints: Number(minRedeemPoints),
        },
      });
    } finally {
      setSaving(false);
    }
  }

  // Worked example: derive live numbers from current inputs
  const earn = Number(earnPointsPer100) || 0;
  const redeemVal = Number(redeemValuePerPoint) || 0;
  const minPts = Number(minRedeemPoints) || 0;
  const exampleSpend = 100;
  const examplePtsEarned = earn;
  const exampleRedeemPts = minPts;
  const exampleRedeemRupees = (minPts * redeemVal).toFixed(2);

  return (
    <div className="space-y-5">
      {/* Enable toggle */}
      <div className="flex items-center justify-between gap-4">
        <label
          htmlFor="loyalty-enabled"
          className="select-none cursor-pointer text-sm font-medium text-gray-800"
        >
          Enable loyalty program
        </label>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            id="loyalty-enabled"
            type="checkbox"
            className="sr-only peer"
            aria-label="Enable loyalty program"
            checked={enabled}
            disabled={saving}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <div className="h-6 w-11 rounded-full bg-gray-200 transition-colors peer-checked:bg-orange-500 peer-disabled:opacity-50 after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all peer-checked:after:translate-x-full" />
        </label>
      </div>

      {/* Rate inputs — shown regardless of enabled so owner can configure before turning on */}
      <div className="space-y-4">
        <div>
          <label
            htmlFor="loyalty-earn"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Points earned per &#8377;100
          </label>
          <input
            id="loyalty-earn"
            type="number"
            min={0}
            step={1}
            aria-label="Points earned per ₹100"
            value={earnPointsPer100}
            disabled={saving}
            onChange={(e) => setEarnPointsPer100(e.target.value)}
            className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-400 disabled:bg-gray-50 disabled:text-gray-400"
          />
        </div>

        <div>
          <label
            htmlFor="loyalty-redeem-value"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            &#8377; value per point
          </label>
          <input
            id="loyalty-redeem-value"
            type="number"
            min={0}
            step={0.01}
            aria-label="₹ value per point"
            value={redeemValuePerPoint}
            disabled={saving}
            onChange={(e) => setRedeemValuePerPoint(e.target.value)}
            className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-400 disabled:bg-gray-50 disabled:text-gray-400"
          />
          <p className="mt-1 text-xs text-gray-500">
            How much each point is worth in rupees when a customer redeems.
          </p>
        </div>

        <div>
          <label
            htmlFor="loyalty-min-redeem"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Minimum points to redeem
          </label>
          <input
            id="loyalty-min-redeem"
            type="number"
            min={0}
            step={1}
            aria-label="Minimum points to redeem"
            value={minRedeemPoints}
            disabled={saving}
            onChange={(e) => setMinRedeemPoints(e.target.value)}
            className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-400 disabled:bg-gray-50 disabled:text-gray-400"
          />
          <p className="mt-1 text-xs text-gray-500">
            Customers must accumulate at least this many points before they can redeem.
          </p>
        </div>
      </div>

      {/* Worked example — live, derived from current input values */}
      <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
        <p className="font-medium text-gray-700 mb-1">How this works for your customers</p>
        <p>
          A customer spending &#8377;{exampleSpend} earns{' '}
          <span className="font-semibold text-gray-800">{examplePtsEarned} point{examplePtsEarned !== 1 ? 's' : ''}</span>.
          Once they reach{' '}
          <span className="font-semibold text-gray-800">{exampleRedeemPts} points</span>, they can redeem for{' '}
          <span className="font-semibold text-gray-800">&#8377;{exampleRedeemRupees} off</span>.
        </p>
      </div>

      {/* Save button */}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:ring-offset-1 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save loyalty settings'}
      </button>
    </div>
  );
}
