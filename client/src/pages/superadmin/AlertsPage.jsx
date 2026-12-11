import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';

const SEVERITY_STYLES = {
  critical: { bg: 'bg-red-500/10', text: 'text-red-600', dot: 'bg-red-500' },
  warning: { bg: 'bg-amber-500/10', text: 'text-amber-600', dot: 'bg-amber-500' },
};

const TYPE_LABELS = {
  no_orders: 'No Orders',
  volume_drop: 'Volume Drop',
  no_login: 'No Login',
  health_decline: 'Health Decline',
  trial_expiring: 'Trial Expiring',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function AlertCard({ alert, onDismiss, onNavigate }) {
  const sev = SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.warning;
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-white p-4 shadow-sm">
      <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${sev.dot}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-900">{alert.message}</p>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-400">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${sev.bg} ${sev.text}`}>
            {TYPE_LABELS[alert.type] || alert.type}
          </span>
          <span>{elapsed(alert.createdAt)}</span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onNavigate(`/superadmin/restaurants/${alert.restaurantId}`)}
          className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.06]"
        >
          View
        </button>
        <button
          onClick={() => onDismiss(alert._id)}
          className="rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-400 transition hover:bg-black/[0.06] hover:text-gray-600"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

export default function AlertsPage() {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const fetchAlerts = () => {
    // limit: 200 mirrors the page's old hardcoded cap. Alerts is a small live triage queue
    // (split into Critical/Warning sections client-side, not a browsable history), so there's
    // no Prev/Next here — see task-12-report.md for why that's an intentional omission.
    api.get('/superadmin/alerts', { params: { limit: 200 } })
      .then(({ data }) => setAlerts(data.items))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchAlerts(); }, []);

  const handleDismiss = async (id) => {
    try {
      await api.patch(`/superadmin/alerts/${id}/dismiss`);
      setAlerts((prev) => prev.filter((a) => a._id !== id));
    } catch { /* ignore */ }
  };

  const critical = alerts.filter((a) => a.severity === 'critical');
  const warnings = alerts.filter((a) => a.severity === 'warning');

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Alerts</h1>
        <p className="mt-1 text-[15px] text-gray-400">
          {loading ? 'Loading...' : `${alerts.length} active alert${alerts.length !== 1 ? 's' : ''}`}
        </p>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : alerts.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">All clear</p>
          <p className="mt-1 text-[13px] text-gray-300">No active alerts</p>
        </div>
      ) : (
        <div className="space-y-8">
          {critical.length > 0 && (
            <div>
              <p className="mb-3 text-[12px] font-medium uppercase tracking-wider text-red-500">Critical ({critical.length})</p>
              <div className="space-y-2">
                {critical.map((a) => (
                  <AlertCard key={a._id} alert={a} onDismiss={handleDismiss} onNavigate={navigate} />
                ))}
              </div>
            </div>
          )}

          {warnings.length > 0 && (
            <div>
              <p className="mb-3 text-[12px] font-medium uppercase tracking-wider text-amber-500">Warnings ({warnings.length})</p>
              <div className="space-y-2">
                {warnings.map((a) => (
                  <AlertCard key={a._id} alert={a} onDismiss={handleDismiss} onNavigate={navigate} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
