import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import Alert from '../../components/ui/Alert.jsx';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';
import {
  PLAN_FEATURES,
  getPlanDisplayName,
  SEGMENT_PLAN_TEMPLATES,
  FEATURE_LABELS,
  FEATURE_DESCRIPTIONS,
  getValidTemplateKeysForSegment,
  getSuperadminFeatureGroups,
  isPlanTemplateKeyValidForSegment,
} from '../../config/plans.js';
import PlanPriceBreakdown from '../../components/superadmin/PlanPriceBreakdown.jsx';

const ALL_FEATURE_KEYS = Object.keys(PLAN_FEATURES.starter).filter((k) => k !== 'tableLimit');
const PLAN_OPTIONS = [
  { value: 'starter', label: 'Starter' },
  { value: 'growth', label: 'Growth' },
  { value: 'pro', label: 'Pro' },
  { value: 'enterprise', label: 'Enterprise' },
  { value: 'custom', label: 'Custom' },
];
const BILLING_OPTIONS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly (2 months free)' },
];
const TRIAL_OPTIONS = [
  { value: 0, label: 'No trial' },
  { value: 7, label: '7 days (2 tables max)' },
  { value: 14, label: '14 days (2 tables max)' },
];
const SEGMENT_OPTIONS = [
  { value: '', label: '— Not set —' },
  { value: 'cafe', label: 'Cafe' },
  { value: 'qsr', label: 'QSR' },
  { value: 'cloud_kitchen', label: 'Cloud Kitchen' },
  { value: 'restro', label: 'Restaurant' },
  { value: 'restro_hotel', label: 'Restro + Hotel' },
  { value: 'bar_restro', label: 'Bar + Restro' },
  { value: 'bar_restro_hotel', label: 'Bar + Restro + Hotel' },
  { value: 'other', label: 'Other' },
];

function getDefaultFeatureChecks(tier, overrides = {}) {
  const base = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const out = {};
  ALL_FEATURE_KEYS.forEach((k) => {
    out[k] = overrides[k] === true || (overrides[k] !== false && base[k] === true);
  });
  return out;
}

export default function RestaurantsPage() {
  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [planModal, setPlanModal] = useState(null); // { restaurant, activate: true|false }
  const [planModalError, setPlanModalError] = useState('');

  const navigate = useNavigate();
  const [filters, setFilters] = useState({ segment: '', status: '', tier: '', healthRange: '', search: '', includeTestStores: false });

  const fetchRestaurants = () => {
    const params = {};
    if (filters.segment) params.segment = filters.segment;
    if (filters.status) params.status = filters.status;
    if (filters.tier) params.tier = filters.tier;
    if (filters.healthRange) params.healthRange = filters.healthRange;
    if (filters.search) params.search = filters.search;
    if (filters.includeTestStores) params.includeTestStores = 'true';
    axios
      .get('/superadmin/restaurants', { params })
      .then(({ data }) => setRestaurants(data))
      .catch(() => setError('Failed to load restaurants'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRestaurants();
  }, [filters]);

  const formatDateForInput = (d) => {
    if (!d) return '';
    const date = new Date(d);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
  };

  const openPlanModal = (restaurant, activate) => {
    setPlanModalError('');
    const tier = restaurant.plan?.tier || 'starter';
    const overrides = restaurant.plan?.featureOverrides || {};
    const trialEndsAt = restaurant.plan?.trialEndsAt;
    const now = new Date();
    const trialDays = trialEndsAt && new Date(trialEndsAt) > now ? null : 0;
    setPlanModal({
      restaurant,
      activate,
      segment: restaurant.segment || '',
      planTier: tier,
      planTemplateKey: restaurant.plan?.planTemplateKey || '',
      planBillingInterval: restaurant.plan?.billingInterval || 'monthly',
      trialDays: trialDays ?? 0,
      currentPeriodEndsAt: formatDateForInput(restaurant.plan?.currentPeriodEndsAt),
      featureChecks: getDefaultFeatureChecks(tier, overrides),
      customLabel: restaurant.plan?.customLabel || '',
      customMonthlyPrice: restaurant.plan?.customMonthlyPrice != null ? String(restaurant.plan.customMonthlyPrice) : '',
    });
  };

  const applyTemplateInModal = (templateKey) => {
    if (!templateKey || !planModal) return;
    if (templateKey === 'custom') {
      setPlanModal((p) => ({ ...p, planTier: 'custom', planTemplateKey: 'custom', featureChecks: getDefaultFeatureChecks('custom') }));
      return;
    }
    const template = SEGMENT_PLAN_TEMPLATES[templateKey];
    if (template) {
      const overrides = template.featureOverrides || {};
      setPlanModal((p) => ({
        ...p,
        planTier: template.tier,
        planTemplateKey: templateKey,
        featureChecks: getDefaultFeatureChecks(template.tier, overrides),
        customLabel: template.tier === 'custom' ? template.label : p.customLabel,
        customMonthlyPrice: template.tier === 'custom' && template.monthlyPrice ? String(template.monthlyPrice) : p.customMonthlyPrice,
      }));
    }
  };

  const buildFeatureOverridesFromModal = () => {
    if (!planModal) return undefined;
    const templateKey = planModal.planTemplateKey;
    const template = templateKey && templateKey !== 'custom' ? SEGMENT_PLAN_TEMPLATES[templateKey] : null;
    if (template) {
      const templateOverrides = template.featureOverrides || {};
      const customizations = {};
      ALL_FEATURE_KEYS.forEach((key) => {
        const templateVal = templateOverrides[key] !== undefined ? templateOverrides[key] === true : (PLAN_FEATURES[template.tier] || PLAN_FEATURES.starter)[key] === true;
        if (planModal.featureChecks[key] !== templateVal) customizations[key] = planModal.featureChecks[key];
      });
      return Object.keys(customizations).length > 0 ? customizations : undefined;
    }
    const tierFeatures = PLAN_FEATURES[planModal.planTier] || PLAN_FEATURES.starter;
    const overrides = {};
    ALL_FEATURE_KEYS.forEach((key) => {
      const planDefault = tierFeatures[key] === true;
      if (planModal.featureChecks[key] !== planDefault) overrides[key] = planModal.featureChecks[key];
    });
    return Object.keys(overrides).length > 0 ? overrides : undefined;
  };

  const handleSavePlan = () => {
    if (!planModal?.restaurant) return;
    const { restaurant, activate, planTier, planBillingInterval, trialDays, currentPeriodEndsAt } = planModal;
    const templateKey =
      planModal.planTemplateKey && planModal.planTemplateKey !== 'custom'
        ? planModal.planTemplateKey
        : null;
    if (templateKey && !isPlanTemplateKeyValidForSegment(templateKey, planModal.segment)) {
      setPlanModalError('Selected plan template does not match segment.');
      return;
    }
    setPlanModalError('');
    setUpdatingId(restaurant._id);
    const payload = {
      planTier,
      planBillingInterval,
      trialDays: trialDays ?? 0,
      segment: planModal.segment || undefined,
      planTemplateKey: planModal.planTemplateKey && planModal.planTemplateKey !== 'custom' ? planModal.planTemplateKey : undefined,
      featureOverrides: buildFeatureOverridesFromModal(),
      customLabel: planTier === 'custom' && planModal.customLabel?.trim() ? planModal.customLabel.trim() : undefined,
      customMonthlyPrice: planTier === 'custom' && planModal.customMonthlyPrice !== '' ? Number(planModal.customMonthlyPrice) : undefined,
    };
    if (activate) payload.planActive = true;
    if (currentPeriodEndsAt && currentPeriodEndsAt.trim()) payload.currentPeriodEndsAt = currentPeriodEndsAt.trim();
    axios
      .patch(`/superadmin/restaurants/${restaurant._id}`, payload)
      .then(() => {
        setPlanModal(null);
        setPlanModalError('');
        fetchRestaurants();
      })
      .catch((err) => {
        const msg = err.response?.data?.error || 'Update failed';
        setPlanModalError(msg);
        setError(msg);
      })
      .finally(() => setUpdatingId(null));
  };

  const handleSuspend = (restaurant, suspend) => {
    setUpdatingId(restaurant._id);
    axios
      .patch(`/superadmin/restaurants/${restaurant._id}`, { suspend })
      .then(() => fetchRestaurants())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'))
      .finally(() => setUpdatingId(null));
  };

  const handleIssueWarning = (restaurant) => {
    const reason = window.prompt('Warning reason:');
    if (!reason || !reason.trim()) return;
    setUpdatingId(restaurant._id);
    axios
      .post(`/superadmin/restaurants/${restaurant._id}/warn`, { reason: reason.trim() })
      .then(() => fetchRestaurants())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'))
      .finally(() => setUpdatingId(null));
  };

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Restaurants</h1>
      <p className="mb-6 text-sm text-gray-500">List all restaurants. Activate plan or suspend.</p>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div>
          <label className="mb-1 block text-xs text-gray-500">Search</label>
          <input
            type="text"
            placeholder="Name, email, phone…"
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            className="w-44 rounded border border-gray-300 px-2 py-1.5 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-gray-500">Status</label>
          <select
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            className="rounded border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
            <option value="overdue">Overdue</option>
            <option value="suspended">Suspended</option>
            <option value="test">Test Stores</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-gray-500">Segment</label>
          <select
            value={filters.segment}
            onChange={(e) => setFilters((f) => ({ ...f, segment: e.target.value }))}
            className="rounded border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">All</option>
            <option value="cafe">Cafe</option>
            <option value="qsr">QSR</option>
            <option value="cloud_kitchen">Cloud Kitchen</option>
            <option value="restro">Restaurant</option>
            <option value="restro_hotel">Restro + Hotel</option>
            <option value="bar_restro">Bar + Restro</option>
            <option value="bar_restro_hotel">Bar + Restro + Hotel</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-gray-500">Health</label>
          <select
            value={filters.healthRange}
            onChange={(e) => setFilters((f) => ({ ...f, healthRange: e.target.value }))}
            className="rounded border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">All</option>
            <option value="green">Healthy (70+)</option>
            <option value="yellow">At Risk (40-69)</option>
            <option value="red">Critical (&lt;40)</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-gray-500">Tier</label>
          <select
            value={filters.tier}
            onChange={(e) => setFilters((f) => ({ ...f, tier: e.target.value }))}
            className="rounded border border-gray-300 px-2 py-1.5 text-sm"
          >
            <option value="">All</option>
            <option value="starter">Starter</option>
            <option value="growth">Growth</option>
            <option value="pro">Pro</option>
            <option value="enterprise">Enterprise</option>
            <option value="custom">Custom</option>
          </select>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          <input
            type="checkbox"
            checked={filters.includeTestStores}
            onChange={(e) => setFilters((f) => ({ ...f, includeTestStores: e.target.checked }))}
          />
          Include test stores
        </label>
      </div>

      {loading ? (
        <p className="text-gray-500">Loading…</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Name
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Owner email
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  City
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Segment
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Plan
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Active
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Status
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Compl. score
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">Health</th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Warnings
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-500">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {restaurants.map((r) => (
                <tr key={r._id}>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    <button onClick={() => navigate(`/superadmin/restaurants/${r._id}`)} className="font-medium text-primary-600 hover:underline">
                      {r.name}
                    </button>
                    {r.isTestStore && <span className="ml-1.5 rounded bg-gray-100 px-1 py-0.5 text-[10px] text-gray-500">TEST</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.owner?.email ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.city ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {SEGMENT_OPTIONS.find((o) => o.value === (r.segment || ''))?.label ?? (r.segment || '—')}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.plan?.tier
                      ? (() => {
                          const label = r.plan.customLabel || getPlanDisplayName(r.plan.tier);
                          const interval = r.plan.billingInterval === 'yearly' ? 'yearly' : 'monthly';
                          const trialEndsAt = r.plan?.trialEndsAt;
                          const onTrial = trialEndsAt && new Date(trialEndsAt) > new Date();
                          if (onTrial) {
                            const d = new Date(trialEndsAt);
                            return `${label} (trial until ${d.toLocaleDateString()})`;
                          }
                          const periodEnd = r.plan?.currentPeriodEndsAt;
                          if (periodEnd) {
                            const endDate = new Date(periodEnd);
                            return `${label} (${interval}, until ${endDate.toLocaleDateString()})`;
                          }
                          return `${label} (${interval})`;
                        })()
                      : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {r.plan?.isActive ? (
                      <span className="text-green-600">Yes</span>
                    ) : (
                      <span className="text-gray-500">No</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {r.isSuspended ? (
                      <span className="text-red-600">Suspended</span>
                    ) : (
                      <span className="text-gray-600">Active</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {r.complaintScoreFlag ? (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                        {r.complaintScore ?? 0}%
                      </span>
                    ) : (
                      <span className="text-gray-600">{r.complaintScore ?? 0}%</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    <HealthBadge score={r.healthScore} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.warningCount ?? 0}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    <div className="flex flex-wrap gap-2">
                      {!r.isSuspended && (
                        <button
                          type="button"
                          onClick={() => handleIssueWarning(r)}
                          disabled={updatingId === r._id}
                          className="rounded border border-amber-500 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 disabled:opacity-50"
                        >
                          Issue warning
                        </button>
                      )}
                      {!r.plan?.isActive && (
                        <button
                          type="button"
                          onClick={() => openPlanModal(r, true)}
                          disabled={updatingId === r._id}
                          className="rounded border border-green-600 bg-green-50 px-2 py-1 text-xs font-medium text-green-700 disabled:opacity-50"
                        >
                          Activate plan
                        </button>
                      )}
                      {(r.plan?.isActive || (r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > new Date())) && (
                        <button
                          type="button"
                          onClick={() => openPlanModal(r, false)}
                          disabled={updatingId === r._id}
                          className="rounded border border-gray-400 bg-gray-50 px-2 py-1 text-xs font-medium text-gray-700 disabled:opacity-50"
                        >
                          Edit plan
                        </button>
                      )}
                      {r.isSuspended ? (
                        <button
                          type="button"
                          onClick={() => handleSuspend(r, false)}
                          disabled={updatingId === r._id}
                          className="rounded border border-gray-400 bg-gray-50 px-2 py-1 text-xs font-medium text-gray-700 disabled:opacity-50"
                        >
                          Unsuspend
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSuspend(r, true)}
                          disabled={updatingId === r._id}
                          className="rounded border border-red-300 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 disabled:opacity-50"
                        >
                          Suspend
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {planModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg bg-white p-4 shadow-lg">
            <h3 className="mb-4 font-semibold text-gray-900">
              {planModal.activate ? 'Activate plan' : 'Edit plan'} — {planModal.restaurant?.name}
            </h3>
            {planModalError && (
              <div className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {planModalError}
              </div>
            )}
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-sm text-gray-600">Segment</label>
                <select
                  value={planModal.segment}
                  onChange={(e) => {
                    setPlanModalError('');
                    setPlanModal((p) => ({ ...p, segment: e.target.value, planTemplateKey: '' }));
                  }}
                  className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                >
                  {SEGMENT_OPTIONS.map((o) => (
                    <option key={o.value || 'none'} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-2 block text-sm text-gray-600">Template</label>
                <div className="flex flex-wrap gap-2">
                  {getValidTemplateKeysForSegment(planModal.segment).map((key) => {
                    const t = key === 'custom' ? { label: 'Custom' } : SEGMENT_PLAN_TEMPLATES[key];
                    if (!t) return null;
                    const isSelected = planModal.planTemplateKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setPlanModalError('');
                          applyTemplateInModal(key);
                        }}
                        className={`flex flex-col items-start rounded-lg border px-3 py-1.5 text-left text-sm ${isSelected ? 'border-primary-600 bg-primary-50' : 'border-gray-300'}`}
                      >
                        <span className="font-medium">{t.label}</span>
                        {key !== 'custom' && t.monthlyPrice != null && (
                          <span className="text-xs text-gray-600">
                            ₹{t.monthlyPrice}/mo · ₹{t.yearlyPrice ?? t.monthlyPrice * 10}/yr
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-sm text-gray-600">Plan tier</label>
                  <select
                    value={planModal.planTier}
                    onChange={(e) => {
                      setPlanModalError('');
                      setPlanModal((p) => ({
                        ...p,
                        planTier: e.target.value,
                        planTemplateKey: '',
                        featureChecks: getDefaultFeatureChecks(e.target.value),
                      }));
                    }}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  >
                    {PLAN_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm text-gray-600">Billing</label>
                  <select
                    value={planModal.planBillingInterval}
                    onChange={(e) => setPlanModal((p) => ({ ...p, planBillingInterval: e.target.value }))}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  >
                    {BILLING_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-sm text-gray-600">Trial</label>
                  <select
                    value={planModal.trialDays ?? 0}
                    onChange={(e) => setPlanModal((p) => ({ ...p, trialDays: Number(e.target.value) }))}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  >
                    {TRIAL_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-sm text-gray-600">Valid until</label>
                  <input
                    type="date"
                    value={planModal.currentPeriodEndsAt ?? ''}
                    onChange={(e) => setPlanModal((p) => ({ ...p, currentPeriodEndsAt: e.target.value }))}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium text-gray-700">Features</p>
                {getSuperadminFeatureGroups(planModal.segment).map(([title, keys]) => (
                  <div key={title} className="mb-2">
                    <p className="text-xs text-gray-500">{title}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {keys.filter((k) => ALL_FEATURE_KEYS.includes(k)).map((key) => (
                        <label key={key} className="flex cursor-pointer items-center gap-1.5 text-sm" title={FEATURE_DESCRIPTIONS[key]}>
                          <input
                            type="checkbox"
                            checked={planModal.featureChecks[key] === true}
                            onChange={() => {
                              setPlanModalError('');
                              setPlanModal((p) => ({
                                ...p,
                                featureChecks: { ...p.featureChecks, [key]: !p.featureChecks[key] },
                              }));
                            }}
                            className="rounded border-gray-300"
                          />
                          {FEATURE_LABELS[key] || key}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {planModal.planTier === 'custom' && (
                <>
                  <div>
                    <label className="mb-1 block text-sm text-gray-600">Custom plan label</label>
                    <input
                      type="text"
                      value={planModal.customLabel}
                      onChange={(e) => setPlanModal((p) => ({ ...p, customLabel: e.target.value }))}
                      className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                      placeholder="e.g. Special Cafe Deal"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-gray-600">Monthly price (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={planModal.customMonthlyPrice}
                      onChange={(e) => setPlanModal((p) => ({ ...p, customMonthlyPrice: e.target.value }))}
                      className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                      placeholder="For billing records"
                    />
                  </div>
                </>
              )}

              <PlanPriceBreakdown
                featureChecks={planModal.featureChecks}
                planTemplateKey={planModal.planTemplateKey}
                planTier={planModal.planTier}
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPlanModal(null)}
                className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePlan}
                disabled={updatingId === planModal.restaurant._id}
                className="rounded bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {planModal.activate ? 'Activate' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
