import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Alert from '../../components/ui/Alert.jsx';

const PLAN_OPTIONS = [
  { value: 'starter', label: 'Starter' },
  { value: 'growth', label: 'Growth' },
  { value: 'pro', label: 'Pro' },
  { value: 'enterprise', label: 'Enterprise' },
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

export default function RestaurantsPage() {
  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [planModal, setPlanModal] = useState(null); // { restaurant, activate: true|false }

  const fetchRestaurants = () => {
    axios
      .get('/superadmin/restaurants')
      .then(({ data }) => setRestaurants(data))
      .catch(() => setError('Failed to load restaurants'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRestaurants();
  }, []);

  const formatDateForInput = (d) => {
    if (!d) return '';
    const date = new Date(d);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
  };

  const openPlanModal = (restaurant, activate) => {
    const trialEndsAt = restaurant.plan?.trialEndsAt;
    const now = new Date();
    const trialDays = trialEndsAt && new Date(trialEndsAt) > now
      ? null
      : 0;
    setPlanModal({
      restaurant,
      activate,
      planTier: restaurant.plan?.tier || 'starter',
      planBillingInterval: restaurant.plan?.billingInterval || 'monthly',
      trialDays: trialDays ?? 0,
      currentPeriodEndsAt: formatDateForInput(restaurant.plan?.currentPeriodEndsAt),
    });
  };

  const handleSavePlan = () => {
    if (!planModal?.restaurant) return;
    const { restaurant, activate, planTier, planBillingInterval, trialDays, currentPeriodEndsAt } = planModal;
    setUpdatingId(restaurant._id);
    const payload = { planTier, planBillingInterval, trialDays: trialDays ?? 0 };
    if (activate) payload.planActive = true;
    if (currentPeriodEndsAt && currentPeriodEndsAt.trim()) payload.currentPeriodEndsAt = currentPeriodEndsAt.trim();
    axios
      .patch(`/superadmin/restaurants/${restaurant._id}`, payload)
      .then(() => {
        setPlanModal(null);
        fetchRestaurants();
      })
      .catch((err) => setError(err.response?.data?.error || 'Update failed'))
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
    setUpdatingId(restaurant._id);
    axios
      .post(`/superadmin/restaurants/${restaurant._id}/warn`)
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
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-900">{r.name}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.owner?.email ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.city ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">
                    {r.plan?.tier
                      ? (() => {
                          const tier = r.plan.tier;
                          const interval = r.plan.billingInterval === 'yearly' ? 'yearly' : 'monthly';
                          const trialEndsAt = r.plan?.trialEndsAt;
                          const onTrial = trialEndsAt && new Date(trialEndsAt) > new Date();
                          if (onTrial) {
                            const d = new Date(trialEndsAt);
                            return `${tier} (trial until ${d.toLocaleDateString()}, 2 tables max)`;
                          }
                          const periodEnd = r.plan?.currentPeriodEndsAt;
                          if (periodEnd) {
                            const endDate = new Date(periodEnd);
                            return `${tier} (${interval}, until ${endDate.toLocaleDateString()})`;
                          }
                          return `${tier} (${interval})`;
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
                      {r.plan?.isActive && (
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-sm rounded-lg bg-white p-4 shadow-lg">
            <h3 className="mb-3 font-semibold text-gray-900">
              {planModal.activate ? 'Activate plan' : 'Edit plan'}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm text-gray-600">Plan</label>
                <select
                  value={planModal.planTier}
                  onChange={(e) => setPlanModal((p) => ({ ...p, planTier: e.target.value }))}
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
                <label className="mb-1 block text-sm text-gray-600">
                  Valid until (optional, leave empty to auto-set from billing)
                </label>
                <input
                  type="date"
                  value={planModal.currentPeriodEndsAt ?? ''}
                  onChange={(e) => setPlanModal((p) => ({ ...p, currentPeriodEndsAt: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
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
