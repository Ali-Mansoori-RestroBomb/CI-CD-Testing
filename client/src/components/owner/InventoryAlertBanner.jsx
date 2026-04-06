import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function InventoryAlertBanner({ restaurantId }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/inventory/alerts`)
      .then((r) => setData(r.data))
      .catch(() => setData(null));
  }, [restaurantId]);

  if (!data || !data.total) return null;

  const alerts = data.alerts || [];

  return (
    <div
      className={`rounded-xl px-4 py-3 mb-4 flex items-start gap-3 ${
        data.critical > 0 ? 'bg-red-50 border border-red-200' : 'bg-amber-50 border border-amber-200'
      }`}
      role="region"
      aria-label="Inventory alerts"
    >
      <span className="text-sm font-bold mt-0.5 text-gray-800">{data.critical > 0 ? '!' : 'i'}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-sm text-gray-800">
          {data.critical > 0
            ? `${data.critical} critical inventory alert${data.critical !== 1 ? 's' : ''}`
            : `${data.total} inventory alert${data.total !== 1 ? 's' : ''}`}
        </p>
        <div className="mt-1 space-y-0.5">
          {alerts.slice(0, 3).map((a) => (
            <p key={a._id} className="text-xs text-gray-600">
              <span className="font-medium text-gray-800">{a.ingredientName}</span>
              {': '}
              {a.suggestedAction ||
                (a.alertType === 'expiring'
                  ? `expires in ${a.details?.daysUntilExpiry ?? '?'} days`
                  : a.alertType === 'low_stock'
                    ? 'low stock'
                    : a.alertType === 'overstock'
                      ? 'overstocked'
                      : 'waste pattern detected')}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
