import { useMemo, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { getPlanFeatures } from '../../config/plans.js';

/**
 * Smart Features — the owner's own switchboard.
 *
 * Everything here is already paid for and already released; the only thing this
 * screen decides is whether the owner WANTS it. So a checkbox can only ever switch
 * something OFF: unticking writes `settings.smartFeatures[key] = false`, which
 * `getPlanFeatures()` applies as its last layer. There is no path from here to
 * enabling something the tier does not include — that would be a billing hole, not
 * a setting.
 *
 * Only advisory features are listed. A checkbox that hid the whole inventory module
 * or Fast POS would be a support ticket, not a feature, so structural capabilities
 * are deliberately absent even though they are plan-gated the same way.
 */

/** Advisory features, grouped the way an owner thinks about their shop. */
export const FEATURE_GROUPS = [
  {
    title: 'Kitchen',
    blurb: 'How the kitchen screen behaves during service.',
    features: [
      { key: 'kitchenNarrator', label: 'Kitchen narrator', hint: 'Calls out new and overdue orders aloud' },
      { key: 'adaptiveEta', label: 'Adaptive ETA', hint: 'Quotes prep times from how the kitchen is actually running, not a fixed number' },
      { key: 'customerCourseTracking', label: 'Course tracking', hint: 'Shows the guest which course is being cooked' },
    ],
  },
  {
    title: 'Selling',
    blurb: 'Suggestions shown while an order is being taken.',
    features: [
      { key: 'upsell', label: 'Upsell prompts', hint: 'Suggests a side or a drink to go with what is in the cart' },
      { key: 'sizeNudge', label: 'Size nudge', hint: 'Offers the larger size when the margin is better' },
      { key: 'comboSuggester', label: 'Combo suggestions', hint: 'Spots when the cart is one item away from a combo' },
      { key: 'frequentItems', label: 'Frequent items', hint: 'Puts a returning customer’s usual order within one tap' },
    ],
  },
  {
    title: 'Menu & pricing',
    blurb: 'Advice about what you sell and what you charge.',
    features: [
      { key: 'menuInsights', label: 'Menu insights', hint: 'Flags dishes that sell badly or earn little' },
      { key: 'menuMatrix', label: 'Menu matrix', hint: 'Sorts the menu into stars, workhorses and duds' },
      { key: 'dynamicPricingHints', label: 'Pricing hints', hint: 'Suggests where a price is leaving money on the table' },
      { key: 'deadHourOffers', label: 'Dead-hour offers', hint: 'Proposes an offer for the hours that stay empty' },
    ],
  },
  {
    title: 'Customers',
    blurb: 'Follow-ups and returning-guest handling.',
    features: [
      { key: 'repeatCustomer', label: 'Repeat customer recognition', hint: 'Greets a returning guest and remembers their usual' },
      { key: 'mood', label: 'Mood engine', hint: 'Reads the room from recent orders and reviews' },
      { key: 'digest', label: 'Weekly digest', hint: 'A written summary of the week, every Monday morning' },
      { key: 'peakHourAlerts', label: 'Peak-hour alerts', hint: 'Warns before a rush you usually get' },
    ],
  },
  {
    title: 'Stock',
    blurb: 'Automatic suggestions about what to reorder and hold.',
    features: [
      { key: 'brainExpectedStock', label: 'Expected stock', hint: 'Predicts today’s closing stock from the usual pattern' },
      { key: 'brainSuggestedPar', label: 'Suggested par levels', hint: 'Proposes a minimum for each ingredient overnight' },
      { key: 'reorderIntelligence', label: 'Reorder intelligence', hint: 'Says what to order and when' },
      { key: 'purchaseSuggestions', label: 'Purchase suggestions', hint: 'Drafts a purchase order from what is running low' },
    ],
  },
];

export default function SmartFeaturesSettings({ restaurant, onSaved }) {
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState('');

  const planFeatures = useMemo(() => getPlanFeatures(restaurant), [restaurant]);
  const optOuts = restaurant?.settings?.smartFeatures || {};
  const batchItems = restaurant?.settings?.kitchen?.batchItems !== false;

  /**
   * Included = the tier grants it (before the owner's own choice). A feature the
   * owner has switched off must stay on screen — otherwise unticking it makes the
   * row vanish and there is no way back.
   */
  const isIncluded = (key) => planFeatures[key] === true || optOuts[key] === false;
  const isOn = (key) => optOuts[key] !== false;

  const save = async (patch, busyKey) => {
    setSaving(busyKey);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: patch });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save that change');
    } finally {
      setSaving(null);
    }
  };

  const toggleFeature = (key, next) => save({ smartFeatures: { [key]: next } }, key);
  const toggleBatching = (next) => save({ kitchen: { batchItems: next } }, '__batching');

  const visibleGroups = FEATURE_GROUPS
    .map((g) => ({ ...g, features: g.features.filter((f) => isIncluded(f.key)) }))
    .filter((g) => g.features.length > 0);

  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600">
        Everything here is included in your plan. Switch off anything you do not want —
        nothing is removed from your bill, it just stops appearing.
      </p>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {/* Not a plan feature — a straight choice about how the kitchen screen groups
          work, so it sits above the entitlement list rather than inside it. */}
      <section>
        <h3 className="text-sm font-semibold text-gray-800">Kitchen screen</h3>
        <p className="mb-2 text-xs text-gray-500">How orders are grouped for whoever is cooking.</p>
        <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          <Row
            label="Group identical items across orders"
            hint={'Four lattes ordered separately appear as one card to make together. '
              + 'Switch off if every order should be plated on its own ticket.'}
            checked={batchItems}
            busy={saving === '__batching'}
            onChange={toggleBatching}
          />
        </div>
      </section>

      {visibleGroups.length === 0 ? (
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
          Your current plan does not include any of the smart features yet.
        </p>
      ) : (
        visibleGroups.map((group) => (
          <section key={group.title}>
            <h3 className="text-sm font-semibold text-gray-800">{group.title}</h3>
            <p className="mb-2 text-xs text-gray-500">{group.blurb}</p>
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {group.features.map((f) => (
                <Row
                  key={f.key}
                  label={f.label}
                  hint={f.hint}
                  checked={isOn(f.key)}
                  busy={saving === f.key}
                  onChange={(next) => toggleFeature(f.key, next)}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function Row({ label, hint, checked, busy, onChange }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 px-3 py-3">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-800">{label}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={busy}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
        className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 text-primary-600 disabled:opacity-40"
      />
    </label>
  );
}
