const severityConfig = {
  critical: { bg: 'bg-red-50', border: 'border-red-200', badge: 'bg-red-100 text-red-700', dot: 'bg-red-500' },
  warning: { bg: 'bg-amber-50', border: 'border-amber-200', badge: 'bg-amber-100 text-amber-700', dot: 'bg-amber-500' },
  info: { bg: 'bg-blue-50', border: 'border-blue-200', badge: 'bg-blue-100 text-blue-700', dot: 'bg-blue-500' },
};

const typeLabels = {
  expiring: 'Expiring',
  low_stock: 'Low Stock',
  overstock: 'Overstock',
  waste_pattern: 'Waste',
};

export default function InventoryAlertsPanel({ data, refetch }) {
  const total = data?.total ?? 0;
  const critical = data?.critical ?? 0;
  const expiring = data?.expiring ?? [];
  const lowStock = data?.low_stock ?? [];

  if (!total) {
    return (
      <div className="py-16 text-center">
        <p className="text-4xl mb-3">&#10003;</p>
        <p className="text-sm text-gray-500 font-medium">All stock levels healthy</p>
        <p className="text-xs text-gray-400 mt-1">No low stock or expiring ingredients detected</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Summary bar */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-semibold text-gray-700">Inventory Alerts</h3>
          <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-medium">
            {total} total
          </span>
          {critical > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-medium">
              {critical} critical
            </span>
          )}
        </div>
        {refetch && (
          <button
            type="button"
            onClick={refetch}
            className="rounded p-1 text-gray-400 hover:text-orange-500 transition"
            title="Refresh"
          >
            <svg className="h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.992 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182M20.015 4.356v4.992" />
            </svg>
          </button>
        )}
      </div>

      {/* Expiring section */}
      {expiring.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-red-600">
            Expiring Soon ({expiring.length})
          </h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {expiring.map((alert, idx) => (
              <AlertCard key={`exp-${alert.id || idx}`} alert={alert} />
            ))}
          </div>
        </div>
      )}

      {/* Low stock section */}
      {lowStock.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-600">
            Low Stock ({lowStock.length})
          </h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {lowStock.map((alert, idx) => (
              <AlertCard key={`low-${alert.id || idx}`} alert={alert} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AlertCard({ alert }) {
  const sev = severityConfig[alert.severity] || severityConfig.info;

  return (
    <div className={`rounded-lg border p-3 space-y-1.5 ${sev.bg} ${sev.border}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`shrink-0 h-2 w-2 rounded-full ${sev.dot}`} />
          <span className="font-medium text-gray-900 text-sm truncate">{alert.name}</span>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${sev.badge}`}>
          {typeLabels[alert.alert_type] || alert.alert_type}
        </span>
      </div>

      <div className="flex items-center gap-3 text-xs text-gray-600">
        <span>
          Stock: <span className="font-medium text-gray-800">{alert.current_stock} {alert.unit}</span>
        </span>
        {alert.days_until_expiry != null && (
          <span>
            Expires: <span className="font-medium text-gray-800">
              {alert.days_until_expiry === 0 ? 'today' : `${alert.days_until_expiry}d`}
            </span>
          </span>
        )}
      </div>

      {alert.action && (
        <p className="text-xs text-gray-700 leading-relaxed">{alert.action}</p>
      )}
    </div>
  );
}
