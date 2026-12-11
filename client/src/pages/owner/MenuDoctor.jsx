import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import MenuDoctorQuadrant from '../../components/owner/MenuDoctorQuadrant.jsx';
import { useAuthStore } from '../../store/authStore.js';
import { hasPlanFeature } from '../../config/plans.js';

const QUADRANT_ORDER = ['star', 'workhorse', 'puzzle', 'dog'];

export default function MenuDoctor() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [restaurant, setRestaurant] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null));
  }, []);

  const load = useCallback(
    async (refresh = false) => {
      if (!restaurantId) return;
      try {
        if (refresh) setRefreshing(true);
        else setLoading(true);
        setError('');
        const params = refresh ? { refresh: 'true' } : {};
        const { data } = await axios.get(`/restaurants/${restaurantId}/brain/menu-doctor`, { params });
        setReport(data);
      } catch (e) {
        const msg = e.response?.data?.error || e.message || 'Could not load Menu Doctor';
        setError(msg);
        setReport(null);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [restaurantId]
  );

  useEffect(() => {
    if (!restaurantId || !restaurant) return;
    if (!hasPlanFeature(restaurant, 'menuMatrix')) {
      setLoading(false);
      return;
    }
    load(false);
  }, [restaurantId, restaurant, load]);

  if (!restaurantId) {
    return <div className="p-6 text-gray-500">Sign in as an owner to use Menu Doctor.</div>;
  }

  if (restaurant && !hasPlanFeature(restaurant, 'menuMatrix')) {
    return (
      <div className="mx-auto max-w-lg p-6 text-center">
        <h1 className="text-xl font-semibold text-gray-900">Menu Doctor</h1>
        <p className="mt-2 text-sm text-gray-600">
          Menu Doctor is available on plans that include the menu engineering matrix (Growth and above for your
          segment).
        </p>
        <Link to="/analytics" className="mt-4 inline-block text-sm font-medium text-primary-600 hover:underline">
          View Analytics
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-6">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="p-6 text-center">
        <p className="text-gray-700">{error}</p>
        <button
          type="button"
          onClick={() => load(false)}
          className="mt-3 text-sm font-medium text-primary-600 hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="p-6 text-center text-gray-500">
        Menu Doctor unavailable. Ensure the Brain service is running and Supabase is configured.
      </div>
    );
  }

  const isEmpty = report._empty || report.summary?.total_dishes === 0;

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Menu Doctor</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            Last {report.period_days ?? 30} days
            {report.summary?.total_dishes != null && ` · ${report.summary.total_dishes} dishes analysed`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          disabled={refreshing}
          className="rounded-lg border border-violet-200 px-3 py-1.5 text-sm text-violet-700 hover:bg-violet-50 disabled:opacity-50"
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {isEmpty && (
        <p className="mb-4 rounded-xl border border-amber-100 bg-amber-50/80 px-4 py-3 text-sm text-amber-900">
          No served or delivered orders with line items in the last 30 days. Once you have sales, quadrants will
          populate automatically.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {QUADRANT_ORDER.map((q) => (
          <MenuDoctorQuadrant
            key={q}
            quadrant={q}
            dishes={report.quadrants?.[q] || []}
            description={report.quadrant_descriptions?.[q] || ''}
          />
        ))}
      </div>

      <p className="mt-6 text-center text-xs text-gray-400">Powered by RestroBomb</p>
    </div>
  );
}
