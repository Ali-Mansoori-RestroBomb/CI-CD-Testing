import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function ChurnReportPanel({ data, refetch, restaurantId }) {
  const [refreshing, setRefreshing] = useState(false);

  const report = data;

  if (!report || !report.at_risk_count) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        No at-risk customers detected. Your regulars are coming back on schedule.
      </div>
    );
  }

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await axios.get(`/restaurants/${restaurantId}/brain/churn?refresh=true`);
      refetch();
    } catch {
      // refetch will handle error display via parent
      refetch();
    } finally {
      setRefreshing(false);
    }
  };

  const maskPhone = (phone) => {
    if (!phone) return '----';
    const str = String(phone);
    if (str.length <= 4) return str;
    return '****' + str.slice(-4);
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="font-semibold text-gray-800">Customers at risk</p>
          <p className="text-xs text-gray-500">
            {report.at_risk_count} regular{report.at_risk_count !== 1 ? 's' : ''} overdue for a visit
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-lg border border-orange-200 px-3 py-1.5 text-sm text-orange-700 hover:bg-orange-50 disabled:opacity-50"
        >
          {refreshing ? 'Scanning...' : 'Refresh scan'}
        </button>
      </div>

      <div className="space-y-2">
        {(report.at_risk || []).map((c, i) => (
          <div
            key={`${c.phone_last4 || c.phone || i}-${c.name}`}
            className="flex items-center justify-between rounded-xl border border-orange-100 bg-white px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-800">{c.name || 'Customer'}</p>
              <p className="text-xs text-gray-400">
                {maskPhone(c.phone || c.phone_last4)}
              </p>
              {c.fav_item && (
                <p className="mt-0.5 truncate text-xs text-gray-500">
                  Favorites: {Array.isArray(c.fav_item) ? c.fav_item.join(', ') : c.fav_item}
                </p>
              )}
              {c.fav_items?.length > 0 && !c.fav_item && (
                <p className="mt-0.5 truncate text-xs text-gray-500">
                  Favorites: {c.fav_items.join(', ')}
                </p>
              )}
            </div>
            <div className="shrink-0 text-right ml-3">
              <p className="text-sm font-semibold text-orange-600">{c.days_since_last}d ago</p>
              <p className="text-xs text-gray-400">
                avg gap: {c.avg_gap_days != null ? Math.round(c.avg_gap_days) : '--'}d
              </p>
            </div>
          </div>
        ))}
      </div>

      {report.generated_at && (
        <p className="mt-4 text-center text-xs text-gray-400">
          Last scanned: {new Date(report.generated_at).toLocaleString()}
        </p>
      )}
    </div>
  );
}
