import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function InventoryAlertBanner({ restaurantId }) {
  const [alerts, setAlerts] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/brain/inventory-alerts`)
      .then((r) => setAlerts(r.data))
      .catch(() => setAlerts(null));
  }, [restaurantId]);

  if (!alerts || !alerts.total) return null;

  return (
    <div
      className={`rounded-xl px-4 py-3 mb-4 flex items-start gap-3 ${
        alerts.critical > 0 ? 'bg-red-50 border border-red-200' : 'bg-amber-50 border border-amber-200'
      }`}
      role="region"
      aria-label="Inventory alerts"
    >
      <span className="text-sm font-bold mt-0.5 text-gray-800">{alerts.critical > 0 ? '!' : 'i'}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-sm text-gray-800">
          {alerts.critical > 0
            ? `${alerts.critical} critical inventory alert${alerts.critical !== 1 ? 's' : ''}`
            : `${alerts.total} inventory alert${alerts.total !== 1 ? 's' : ''}`}
        </p>
        <div className="mt-1 space-y-0.5">
          {(alerts.all_alerts || []).slice(0, 3).map((a, i) => (
            <p key={i} className="text-xs text-gray-600">
              <span className="font-medium text-gray-800">{a.name}</span>
              {': '}
              {a.action ||
                (a.alert_type === 'expiring'
                  ? `expires in ${a.days_until_expiry ?? '?'} days`
                  : 'low stock')}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
