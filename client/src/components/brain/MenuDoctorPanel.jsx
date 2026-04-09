import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

const QUADRANT_ORDER = ['star', 'workhorse', 'puzzle', 'dog'];

const STYLES = {
  star: {
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    badge: 'bg-amber-100 text-amber-800',
    icon: '⭐',
    label: 'Stars',
    desc: 'High popularity + high margin',
  },
  workhorse: {
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    badge: 'bg-blue-100 text-blue-800',
    icon: '🔄',
    label: 'Workhorses',
    desc: 'High popularity + low margin',
  },
  puzzle: {
    bg: 'bg-purple-50',
    border: 'border-purple-200',
    badge: 'bg-purple-100 text-purple-800',
    icon: '🧩',
    label: 'Puzzles',
    desc: 'Low popularity + high margin',
  },
  dog: {
    bg: 'bg-red-50',
    border: 'border-red-200',
    badge: 'bg-red-100 text-red-800',
    icon: '🐕',
    label: 'Dogs',
    desc: 'Low popularity + low margin',
  },
};

export default function MenuDoctorPanel({ data, refetch, restaurantId }) {
  const [refreshing, setRefreshing] = useState(false);

  const report = data;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await axios.get(`/restaurants/${restaurantId}/brain/menu-doctor?refresh=true`);
      refetch();
    } catch {
      refetch();
    } finally {
      setRefreshing(false);
    }
  };

  if (!report || report._empty || report.summary?.total_dishes === 0) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        No menu data yet. Menu Doctor needs served or delivered orders to analyse.
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-500">
            Last {report.period_days ?? 30} days
            {report.summary?.total_dishes != null && ` · ${report.summary.total_dishes} dishes analysed`}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-lg border border-violet-200 px-3 py-1.5 text-sm text-violet-700 hover:bg-violet-50 disabled:opacity-50"
        >
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {QUADRANT_ORDER.map((q) => {
          const s = STYLES[q];
          const dishes = report.quadrants?.[q] || [];
          const description = report.quadrant_descriptions?.[q] || s.desc;

          return (
            <div key={q} className={`${s.bg} rounded-2xl border ${s.border} p-4`}>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-xl leading-none" aria-hidden>
                  {s.icon}
                </span>
                <span className="font-semibold text-gray-900">{s.label}</span>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${s.badge}`}>
                  {dishes.length}
                </span>
              </div>
              <p className="mb-3 text-xs text-gray-600">{description}</p>

              <div className="space-y-2">
                {dishes.map((d, i) => (
                  <div key={d.id || i} className="rounded-xl bg-white/90 p-2.5 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium text-gray-900">{d.name}</p>
                      <span className="shrink-0 text-xs text-gray-500">{d.qty} sold</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-xs text-gray-500">
                      <span>{d.margin_pct != null ? `${d.margin_pct}% margin` : ''}</span>
                      {d.revenue != null && (
                        <span>₹{Math.round(d.revenue).toLocaleString('en-IN')}</span>
                      )}
                    </div>
                    {d.ai_insight && (
                      <p className="mt-1 text-xs italic text-violet-700">{d.ai_insight}</p>
                    )}
                  </div>
                ))}
                {dishes.length === 0 && (
                  <p className="text-center text-xs text-gray-400">No dishes in this quadrant</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
