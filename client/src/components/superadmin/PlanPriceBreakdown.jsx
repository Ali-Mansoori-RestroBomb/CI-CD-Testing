import { getItemizedPrice } from '../../config/plans.js';

/**
 * Itemized price chart for superadmin plan builder.
 * Shows base + per-feature add-ons and total; updates when featureChecks or template change.
 */
export default function PlanPriceBreakdown({ featureChecks, planTemplateKey, planTier }) {
  const { base, lines, totalMonthly, totalYearly, templateLabel } = getItemizedPrice(
    featureChecks || {},
    planTemplateKey
  );

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-4">
      <h4 className="mb-3 text-sm font-semibold text-gray-700">Price breakdown</h4>
      {templateLabel && (
        <p className="mb-2 text-sm font-medium text-gray-900">
          Plan: {templateLabel}
        </p>
      )}
      <div className="space-y-1.5 text-sm">
        {base > 0 && (
          <div className="flex justify-between text-gray-700">
            <span>Base</span>
            <span>₹{base}/mo</span>
          </div>
        )}
        {lines.map(({ key, label, price }) => (
          <div key={key} className="flex justify-between text-gray-600">
            <span>{label}</span>
            <span>₹{price}/mo</span>
          </div>
        ))}
        <div className="mt-2 flex justify-between border-t border-gray-200 pt-2 font-semibold text-gray-900">
          <span>Total</span>
          <span>₹{totalMonthly}/mo (₹{totalYearly.toLocaleString('en-IN')}/yr)</span>
        </div>
      </div>
    </div>
  );
}
