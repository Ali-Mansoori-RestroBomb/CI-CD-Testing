import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function ChurnPanel({ restaurantId }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/brain/churn`)
      .then((r) => setReport(r.data))
      .catch(() => setReport(null))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <div className="mb-6 h-32 rounded-2xl bg-gray-100 animate-pulse" />;
  if (!report || !report.at_risk_count) return null;

  return (
    <div className="mb-6 rounded-2xl border border-orange-200 bg-orange-50/80 p-4">
      <div className="mb-3 flex items-center gap-2">
        <div>
          <p className="font-semibold text-gray-800">Customers at risk</p>
          <p className="text-xs text-gray-500">
            {report.at_risk_count} regular{report.at_risk_count !== 1 ? 's' : ''} overdue for a visit
          </p>
        </div>
      </div>
      <div className="space-y-2">
        {(report.at_risk || []).slice(0, 5).map((c, i) => (
          <div
            key={`${c.phone_last4 || i}-${c.name}`}
            className="flex items-center justify-between rounded-xl bg-white px-3 py-2"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800">{c.name || 'Customer'}</p>
              {c.fav_item && <p className="truncate text-xs text-gray-400">Loves: {c.fav_item}</p>}
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-semibold text-orange-600">{c.days_since_last}d ago</p>
              <p className="text-xs text-gray-400">
                usually every {c.avg_gap_days != null ? Math.round(c.avg_gap_days) : '—'}d
              </p>
            </div>
          </div>
        ))}
      </div>
      {report.at_risk_count > 5 && (
        <p className="mt-2 text-center text-xs text-gray-400">+{report.at_risk_count - 5} more</p>
      )}
    </div>
  );
}
