import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axiosInstance.js';

const STATUS_COLORS = {
  up: 'bg-green-100 text-green-800',
  down: 'bg-red-100 text-red-800',
  error: 'bg-red-100 text-red-800',
  unknown: 'bg-gray-100 text-gray-600',
};

function StatusBadge({ status }) {
  const cls = STATUS_COLORS[status] || STATUS_COLORS.unknown;
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold uppercase ${cls}`}>
      {status}
    </span>
  );
}

function Card({ title, status, children }) {
  return (
    <div className="bg-white rounded-lg border border-gray-200 shadow-sm">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <h3 className="text-sm font-semibold text-gray-700">{title}</h3>
        {status && <StatusBadge status={status} />}
      </div>
      <div className="px-4 py-3 text-sm text-gray-600">{children}</div>
    </div>
  );
}

function KV({ label, value }) {
  return (
    <div className="flex justify-between py-1">
      <span className="text-gray-500">{label}</span>
      <span className="font-medium text-gray-800">{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : (value ?? '—')}</span>
    </div>
  );
}

export default function SystemHealthPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastRefresh, setLastRefresh] = useState(null);

  const fetchHealth = useCallback(() => {
    setLoading(true);
    setError('');
    api.get('/superadmin/system-health')
      .then((r) => {
        setData(r.data);
        setLastRefresh(new Date());
      })
      .catch((err) => setError(err.response?.data?.error || err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 30000);
    return () => clearInterval(interval);
  }, [fetchHealth]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-6">
        <div className="bg-red-50 text-red-700 rounded-lg p-4">
          Failed to load system health: {error}
        </div>
      </div>
    );
  }

  const { brain, mongodb, redis, claudeBudget, brainBudget, printAgents, system, crons } = data || {};

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">System Health</h1>
          {lastRefresh && (
            <p className="text-xs text-gray-400 mt-0.5">
              Last refreshed: {lastRefresh.toLocaleTimeString()} (auto-refresh 30s)
            </p>
          )}
        </div>
        <button
          onClick={fetchHealth}
          disabled={loading}
          className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded-lg hover:bg-orange-600 disabled:opacity-50"
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* Top-level status overview */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatusTile label="Brain / AI" status={brain?.status} />
        <StatusTile label="MongoDB" status={mongodb?.status} />
        <StatusTile label="Redis" status={redis?.status} />
        <StatusTile label="Supabase" status={brain?.supabase === 'connected' ? 'up' : brain?.supabase === 'not_configured' ? 'unknown' : brain?.status === 'up' ? 'down' : 'unknown'} />
        <StatusTile label="Print Agents" status={printAgents?.connected > 0 ? 'up' : 'none'} detail={`${printAgents?.connected ?? 0} connected`} />
      </div>

      {/* Detail cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Brain / Atikan */}
        <Card title="Brain (Atikan AI)" status={brain?.status}>
          {brain?.status === 'up' ? (
            <>
              <KV label="Service" value={brain.service} />
              <KV label="MongoDB (Brain)" value={brain.mongodb} />
              <KV label="Supabase (PG)" value={brain.supabase} />
              <KV label="LLM Provider" value={brain.llm_provider} />
              <KV label="Primary Model" value={brain.primary_model} />
              <KV label="Database URL Set" value={brain.database_url_set} />
            </>
          ) : (
            <p className="text-red-600">{brain?.message || 'Brain service is unreachable'}</p>
          )}
        </Card>

        {/* MongoDB */}
        <Card title="MongoDB" status={mongodb?.status}>
          <KV label="State" value={mongodb?.state} />
          <KV label="Database" value={mongodb?.database} />
          <KV label="Host" value={mongodb?.host} />
        </Card>

        {/* Redis */}
        <Card title="Redis" status={redis?.status}>
          {redis?.status === 'up' ? (
            <>
              <KV label="Ping" value={redis.ping} />
              <KV label="Memory Used" value={redis.usedMemory} />
            </>
          ) : (
            <p className="text-yellow-600">{redis?.message || 'Redis unavailable (using in-memory fallback)'}</p>
          )}
        </Card>

        {/* Claude API Budget */}
        <Card title="Claude API Budget">
          <KV label="API Key Configured" value={claudeBudget?.apiKeyConfigured} />
          <KV label="Global Daily Max" value={claudeBudget?.globalMaxCalls} />
        </Card>

        {/* Brain Budget Limits */}
        <Card title="Brain Budget Limits (per restaurant/day)">
          {brainBudget?.limits && (
            <div className="space-y-1">
              {Object.entries(brainBudget.limits).map(([tier, limits]) => (
                <div key={tier} className="flex items-center justify-between py-1">
                  <span className="capitalize text-gray-500">{tier}</span>
                  <span className="text-gray-800 font-medium text-xs">
                    {limits.brain} brain / {limits.llm} LLM
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Print Agents */}
        <Card title="Print Agents" status={printAgents?.connected > 0 ? 'up' : undefined}>
          <KV label="Connected" value={printAgents?.connected ?? 0} />
          {printAgents?.agents?.length > 0 && (
            <div className="mt-2 space-y-1">
              {printAgents.agents.map((a, i) => (
                <div key={i} className="text-xs bg-gray-50 rounded p-2">
                  <span className="font-mono">{a.restaurantId}</span>
                  <span className="text-gray-400 ml-2">since {new Date(a.connectedAt).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* System Info */}
        <Card title="Server">
          <KV label="Node.js" value={system?.nodeVersion} />
          <KV label="Platform" value={`${system?.platform} / ${system?.arch}`} />
          <KV label="Uptime" value={system?.uptime} />
          <KV label="CPU Cores" value={system?.cpuCount} />
          <KV label="Load Avg" value={system?.loadAvg?.join(' / ')} />
          <KV label="Total Memory" value={system?.totalMemory} />
          <KV label="Free Memory" value={system?.freeMemory} />
          <div className="mt-2 pt-2 border-t border-gray-100">
            <p className="text-xs text-gray-400 mb-1">Process Memory</p>
            <KV label="RSS" value={system?.memoryUsage?.rss} />
            <KV label="Heap Used" value={system?.memoryUsage?.heapUsed} />
            <KV label="Heap Total" value={system?.memoryUsage?.heapTotal} />
          </div>
        </Card>

        {/* Cron Jobs */}
        <Card title={`Cron Jobs (${crons?.jobs?.length ?? 0})`}>
          <div className="max-h-80 overflow-y-auto -mx-1">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-gray-400">
                  <th className="pb-1 px-1">Job</th>
                  <th className="pb-1 px-1">Schedule</th>
                </tr>
              </thead>
              <tbody>
                {crons?.jobs?.map((job, i) => (
                  <tr key={i} className="border-t border-gray-50 hover:bg-gray-50">
                    <td className="py-1.5 px-1">
                      <span className="font-medium text-gray-700">{job.name}</span>
                      <br />
                      <span className="text-gray-400">{job.description}</span>
                    </td>
                    <td className="py-1.5 px-1 font-mono text-gray-500 whitespace-nowrap">{job.schedule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

function StatusTile({ label, status, detail }) {
  const colors = {
    up: 'bg-green-50 border-green-200',
    down: 'bg-red-50 border-red-200',
    error: 'bg-red-50 border-red-200',
    none: 'bg-gray-50 border-gray-200',
    unknown: 'bg-yellow-50 border-yellow-200',
  };
  const dotColors = {
    up: 'bg-green-500',
    down: 'bg-red-500',
    error: 'bg-red-500',
    none: 'bg-gray-400',
    unknown: 'bg-yellow-500',
  };
  const cls = colors[status] || colors.unknown;
  const dot = dotColors[status] || dotColors.unknown;

  return (
    <div className={`rounded-lg border p-3 ${cls}`}>
      <div className="flex items-center gap-2">
        <div className={`w-2.5 h-2.5 rounded-full ${dot}`} />
        <span className="text-sm font-medium text-gray-700">{label}</span>
      </div>
      {detail && <p className="text-xs text-gray-500 mt-1 ml-4.5">{detail}</p>}
    </div>
  );
}
