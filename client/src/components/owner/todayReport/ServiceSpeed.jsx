/**
 * Service speed — timing metrics from the same timestamps that drive the spot-map
 * timer. Avg prep (order created → ready), avg table time (seated → settled),
 * over-limit rate (table time > the configured limit), avg settle (bill asked → paid).
 */
function Stat({ label, value, sub, tone = 'text-gray-900' }) {
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-0.5 text-xl font-bold tabular-nums tracking-tight ${tone}`}>{value}</p>
      {sub && <p className="text-[11px] text-gray-400">{sub}</p>}
    </div>
  );
}

export default function ServiceSpeed({ serviceSpeed }) {
  const s = serviceSpeed || {};
  const has = s.avgPrepMinutes != null || s.avgTurnaroundMinutes != null || (s.settledSessions || 0) > 0;
  const m = (v) => (v == null ? '—' : `${v}m`);
  const overTone =
    s.overLimitPct == null ? 'text-gray-900'
      : s.overLimitPct >= 25 ? 'text-red-600'
      : s.overLimitPct > 0 ? 'text-amber-600'
      : 'text-green-700';

  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-card max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-gray-900">Service speed</h3>
        {s.tableTimeLimitMinutes != null && (
          <span className="text-xs text-gray-400">limit {s.tableTimeLimitMinutes}m</span>
        )}
      </div>
      {!has ? (
        <p className="text-sm text-gray-500">No settled tables yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Avg prep" value={m(s.avgPrepMinutes)} sub="order → ready" />
          <Stat label="Avg table time" value={m(s.avgTurnaroundMinutes)} sub="seated → settled" />
          <Stat
            label="Over limit"
            value={s.overLimitPct == null ? '—' : `${s.overLimitPct}%`}
            sub={`${s.overLimitSessions || 0} of ${s.settledSessions || 0} tables`}
            tone={overTone}
          />
          <Stat label="Avg settle" value={m(s.avgSettleMinutes)} sub="bill → paid" />
        </div>
      )}
    </div>
  );
}
