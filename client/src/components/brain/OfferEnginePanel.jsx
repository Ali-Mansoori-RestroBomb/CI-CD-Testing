import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

const URGENCY_THEME = {
  high: {
    gradient: 'from-rose-50 via-orange-50 to-amber-50',
    ring: 'ring-rose-200/70',
    badge: 'bg-rose-600 text-white',
    badgeSoft: 'bg-rose-100 text-rose-700',
    iconBg: 'bg-rose-500',
    accentText: 'text-rose-700',
    bar: 'bg-rose-500',
  },
  medium: {
    gradient: 'from-amber-50 via-yellow-50 to-orange-50',
    ring: 'ring-amber-200/70',
    badge: 'bg-amber-500 text-white',
    badgeSoft: 'bg-amber-100 text-amber-800',
    iconBg: 'bg-amber-500',
    accentText: 'text-amber-700',
    bar: 'bg-amber-500',
  },
  low: {
    gradient: 'from-sky-50 via-indigo-50 to-violet-50',
    ring: 'ring-sky-200/70',
    badge: 'bg-sky-600 text-white',
    badgeSoft: 'bg-sky-100 text-sky-700',
    iconBg: 'bg-sky-500',
    accentText: 'text-sky-700',
    bar: 'bg-sky-500',
  },
};

const TRIGGER_ICON = {
  expiring_stock: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Z" />
    </svg>
  ),
  slow_items: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 17h4v4H3zM10 11h4v10h-4zM17 5h4v16h-4z" />
    </svg>
  ),
  dead_hours: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 12h3l3-8 4 16 3-8h5" />
    </svg>
  ),
};

function suggestionKey(s) {
  return `${s.trigger}|${s.label}|${(s.item_ids || []).join(',')}`;
}

function formatINR(n) {
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1)}L`;
  if (n >= 1_000) return `₹${(n / 1_000).toFixed(1)}k`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function HourSparkline({ hours, avg, theme }) {
  if (!hours?.length) return null;
  const max = Math.max(...hours.map((h) => h.count), 1);
  return (
    <div className="mt-3">
      <div className="flex items-end gap-1 h-16">
        {hours.map((h) => {
          const heightPct = Math.max(4, (h.count / max) * 100);
          const isDead = h.dead;
          return (
            <div key={h.hour} className="flex-1 flex flex-col items-center gap-1 group">
              <div
                className={`w-full rounded-t transition-all ${
                  isDead
                    ? `${theme.bar} opacity-95 shadow-inner`
                    : 'bg-slate-200 group-hover:bg-slate-300'
                }`}
                style={{ height: `${heightPct}%` }}
                title={`${String(h.hour).padStart(2, '0')}:00 · ${h.count} orders`}
              />
              <span className={`text-[9px] font-mono tabular-nums ${isDead ? theme.accentText : 'text-slate-400'}`}>
                {String(h.hour).padStart(2, '0')}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1">
          <span className={`h-2 w-2 rounded-sm ${theme.bar}`} />
          Dead hour
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-slate-300" />
          Normal
        </span>
        <span className="ml-auto font-mono">avg {avg}/hr</span>
      </div>
    </div>
  );
}

function SuggestionCard({ s, onActivate, activating }) {
  const [expanded, setExpanded] = useState(false);
  const theme = URGENCY_THEME[s.urgency] || URGENCY_THEME.low;
  const icon = TRIGGER_ICON[s.trigger];
  const hours = Math.round((s.duration_minutes || 240) / 60);
  const valueLabel = s.type === 'percentage' ? `${s.value}%` : `₹${s.value}`;
  const impactStr = formatINR(s.projected_impact_inr);
  const subReasons = s.sub_reasons || [];
  const stats = s.stats || {};

  return (
    <div
      className={`relative overflow-hidden rounded-3xl ring-1 ${theme.ring} bg-gradient-to-br ${theme.gradient} shadow-sm transition-all hover:shadow-md`}
    >
      {/* Decorative corner glow */}
      <div className={`pointer-events-none absolute -top-20 -right-20 h-64 w-64 rounded-full blur-3xl opacity-30 ${theme.iconBg}`} />

      <div className="relative p-5 sm:p-6">
        {/* HEADER: icon + trigger + title + value badge */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl text-white ${theme.iconBg}`}>
                {icon}
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${theme.badgeSoft}`}>
                {s.trigger_label || 'Offer'}
              </span>
              {s.urgency === 'high' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-600/10 px-2 py-0.5 text-[10px] font-semibold text-rose-700 animate-pulse">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
                  URGENT
                </span>
              )}
            </div>
            <h3 className="mt-2.5 text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {s.label}
            </h3>
            {s.reason && (
              <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
                {s.reason}
              </p>
            )}
          </div>

          {/* Discount badge column */}
          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className={`flex items-baseline gap-1 rounded-2xl px-4 py-2 ${theme.badge} shadow-sm`}>
              <span className="text-3xl sm:text-4xl font-black tabular-nums leading-none">{valueLabel}</span>
              <span className="text-sm font-bold opacity-90">OFF</span>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              {hours}h window
            </span>
          </div>
        </div>

        {/* Items being discounted */}
        {s.target_items?.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              On
            </span>
            {s.target_items.map((item, idx) => (
              <span
                key={idx}
                className="rounded-full bg-white/90 border border-white shadow-sm px-2.5 py-1 text-xs font-medium text-slate-700"
              >
                {item}
              </span>
            ))}
          </div>
        )}

        {/* Impact + actions row */}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            {impactStr ? (
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-slate-900 tabular-nums">{impactStr}</span>
                <span className="text-xs text-slate-600">
                  {s.projected_impact_label || 'projected impact'}
                </span>
              </div>
            ) : (
              <div className="text-xs text-slate-500">Brain recommendation ready</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/80 bg-white/70 backdrop-blur px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-white"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                <circle cx="12" cy="12" r="10" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 16v-4M12 8h.01" />
              </svg>
              Why this offer?
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => onActivate(s)}
              disabled={activating}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:opacity-60"
            >
              {activating ? (
                <>
                  <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 animate-spin">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
                    <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                  </svg>
                  Activating…
                </>
              ) : (
                <>
                  Activate offer
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 5l7 7-7 7" />
                  </svg>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Expandable WHY panel */}
        {expanded && (
          <div className="mt-5 rounded-2xl border border-white/80 bg-white/70 backdrop-blur p-4">
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
              Brain reasoning
            </p>

            {subReasons.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {subReasons.map((r, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-sm text-slate-700">
                    <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${theme.bar}`} />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            )}

            {stats.kind === 'hourly_traffic' && (
              <HourSparkline hours={stats.hours} avg={stats.avg} theme={theme} />
            )}

            {stats.kind === 'slow_items' && stats.top?.length > 0 && (
              <div className="mt-3 grid gap-2">
                {stats.top.map((t, idx) => {
                  const mo = Math.max(1, t.month_qty);
                  const wkPct = Math.min(100, ((t.week_qty * 4) / mo) * 100);
                  return (
                    <div key={idx} className="text-xs">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-medium text-slate-700">{t.name}</span>
                        <span className="tabular-nums text-slate-500">
                          wk {t.week_qty} · mo {t.month_qty}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div className={`h-full ${theme.bar}`} style={{ width: `${wkPct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {stats.kind === 'expiring' && stats.soonest?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {stats.soonest.map((e, idx) => {
                  const d = e.days_to_expiry;
                  const label =
                    d == null
                      ? 'soon'
                      : d < 0
                      ? 'past expiry'
                      : d === 0
                      ? 'today'
                      : `${d}d left`;
                  return (
                    <span
                      key={idx}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        d != null && d <= 0 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <span className="font-semibold">{e.name}</span>
                      <span className="opacity-75">· {label}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {s.description && (
              <p className="mt-3 text-[11px] text-slate-500">
                {s.description}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function OfferEnginePanel({ data, refetch, restaurantId }) {
  const [activatingKey, setActivatingKey] = useState(null);
  const [error, setError] = useState('');

  const suggestions = data?.suggestions ?? (Array.isArray(data) ? data : []);

  const activate = async (s) => {
    const key = suggestionKey(s);
    setActivatingKey(key);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/brain/offer-suggestions/activate`, {
        label: s.label,
        type: s.type,
        value: s.value,
        item_ids: s.item_ids || [],
        duration_minutes: s.duration_minutes ?? 240,
        trigger: s.trigger,
      });
      refetch();
    } catch (e) {
      setError(e.response?.data?.error || 'Activation failed.');
    } finally {
      setActivatingKey(null);
    }
  };

  if (!suggestions.length) {
    return (
      <div className="rounded-3xl border-2 border-dashed border-slate-200 bg-slate-50 p-12 text-center">
        <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-200 text-slate-500">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6">
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7Z" />
          </svg>
        </div>
        <p className="text-sm font-medium text-slate-600">No offer opportunities right now.</p>
        <p className="mt-1 text-xs text-slate-400">The Brain scans dead hours, slow items and expiring stock continuously.</p>
      </div>
    );
  }

  const totalImpact = suggestions.reduce((sum, s) => sum + (s.projected_impact_inr || 0), 0);
  const totalImpactStr = formatINR(totalImpact);
  const urgentCount = suggestions.filter((s) => s.urgency === 'high').length;

  return (
    <div className="space-y-4">
      {/* BRAIN RATIONALE STRIP */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-violet-900 to-indigo-900 p-5 sm:p-6 text-white shadow-lg">
        <div className="absolute inset-0 opacity-20">
          <div className="absolute -top-10 -left-10 h-40 w-40 rounded-full bg-violet-400 blur-3xl" />
          <div className="absolute top-20 right-10 h-56 w-56 rounded-full bg-indigo-500 blur-3xl" />
          <div className="absolute bottom-0 right-0 h-40 w-40 rounded-full bg-fuchsia-500 blur-3xl" />
        </div>
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 backdrop-blur">
              <span className="flex h-2 w-2">
                <span className="absolute h-2 w-2 animate-ping rounded-full bg-emerald-300 opacity-75" />
                <span className="h-2 w-2 rounded-full bg-emerald-300" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-widest">Brain live</span>
            </div>
            <h2 className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight">
              {suggestions.length} offer{suggestions.length !== 1 ? 's' : ''} ready to fire
              {urgentCount > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-rose-500/90 px-2.5 py-1 text-xs font-bold align-middle">
                  <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                  {urgentCount} urgent
                </span>
              )}
            </h2>
            {totalImpactStr && (
              <p className="mt-2 text-sm text-violet-100">
                Activating everything could recover{' '}
                <span className="font-bold text-white">{totalImpactStr}</span> in
                missed revenue + prevented waste.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={refetch}
            className="inline-flex items-center gap-2 rounded-xl bg-white/10 backdrop-blur px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-white/20"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M4 9a8 8 0 0 1 14-3M20 15a8 8 0 0 1-14 3" />
            </svg>
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </p>
      )}

      {/* SUGGESTION CARDS */}
      <div className="space-y-3">
        {suggestions.map((s) => {
          const key = suggestionKey(s);
          return (
            <SuggestionCard
              key={key}
              s={s}
              onActivate={activate}
              activating={activatingKey === key}
            />
          );
        })}
      </div>
    </div>
  );
}
