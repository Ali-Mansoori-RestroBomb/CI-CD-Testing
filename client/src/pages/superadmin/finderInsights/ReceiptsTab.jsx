// client/src/pages/superadmin/finderInsights/ReceiptsTab.jsx
// Phase 4 demand-receipts dashboard tab (superadmin internal).
//
// Funnel numbers come directly from the finder_fn_receipt_funnel RPC (same
// rows that owner-facing receipts use) — never recomputed client-side.
//
// Area trend uses RAW directional event counts from finder_events, not the
// deduped owner-facing rollup numbers — directional/internal use only.
import { useState, useEffect } from 'react';
import { getReceiptFunnel, getAreaWeeklyTrend } from '../../../api/finderInsights.js';

// ── helpers ──────────────────────────────────────────────────────────────────

/** Format a number or return '—' for null/undefined/NaN. */
function fmt(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return Number(n).toLocaleString();
}

/** Compute conversion % relative to `base`; return '—' on divide-by-zero. */
function pct(numerator, base) {
  if (!base || !numerator) return '—';
  return `${Math.round((numerator / base) * 100)}%`;
}

// ── sub-components ───────────────────────────────────────────────────────────

function FunnelSection({ data }) {
  if (!data || data.error) {
    return <p className="text-sm text-gray-500">No receipt funnel data yet.</p>;
  }

  const sent = data.sent || 0;
  const steps = [
    { key: 'sent',          label: 'Sent',          value: sent,                from: null },
    { key: 'clicked',       label: 'Clicked',        value: data.clicked || 0,  from: sent },
    { key: 'claim_started', label: 'Claim started',  value: data.claim_started || 0, from: sent },
    { key: 'claimed',       label: 'Claimed',        value: data.claimed || 0,  from: sent },
  ];
  const max = Math.max(1, ...steps.map((s) => s.value));

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">
        Week of <span className="font-medium text-gray-600">{data.week_start || '—'}</span>
        {' '}·{' '}
        <span className="font-medium text-gray-600">{fmt(data.total)}</span> receipts in table
      </p>
      {steps.map((s) => (
        <div key={s.key} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-gray-900">{s.label}</span>
            <span className="text-2xl font-semibold tabular-nums text-gray-900">{fmt(s.value)}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
            <div
              className="h-full rounded-full bg-orange-500"
              style={{ width: `${Math.round((s.value / max) * 100)}%` }}
            />
          </div>
          {s.from != null && (
            <p className="mt-1.5 text-xs text-gray-500">
              <span className="font-medium text-gray-700">{pct(s.value, s.from)}</span> of sent
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function AreaTrendSection({ data }) {
  if (!data || !data.rows || data.rows.length === 0) {
    return <p className="text-sm text-gray-500">No area trend data yet.</p>;
  }

  // Group rows by area, keep week order
  const byArea = {};
  const weekSet = new Set();
  for (const row of data.rows) {
    const a = row.area || 'unknown';
    if (!byArea[a]) byArea[a] = {};
    byArea[a][row.week_start] = row;
    weekSet.add(row.week_start);
  }
  const weeks = Array.from(weekSet).sort();
  const areas = Object.keys(byArea).sort();

  // Max imp for mini-bar scaling
  const allImps = data.rows.map((r) => r.imp || 0);
  const maxImp = Math.max(1, ...allImps);

  return (
    <div className="overflow-x-auto">
      {/* Note: raw directional counts, not deduped owner-facing numbers */}
      <p className="mb-3 text-xs italic text-gray-400">
        Raw event counts (directional trend only — not the deduped owner-facing rollup numbers).
      </p>
      <table className="min-w-full text-xs">
        <thead>
          <tr className="border-b border-gray-200">
            <th className="whitespace-nowrap px-3 py-2 text-left font-medium text-gray-600">Area</th>
            {weeks.map((w) => (
              <th key={w} className="whitespace-nowrap px-3 py-2 text-right font-medium text-gray-600">
                {w.slice(5)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {areas.map((area) => (
            <tr key={area} className="border-b border-gray-100 hover:bg-gray-50">
              <td className="whitespace-nowrap px-3 py-2 font-medium text-gray-800">{area}</td>
              {weeks.map((w) => {
                const row = byArea[area][w];
                const imp = row?.imp || 0;
                const wins = row?.wins || 0;
                const dirs = row?.dirs || 0;
                return (
                  <td key={w} className="px-3 py-2 text-right tabular-nums">
                    {imp > 0 ? (
                      <div className="flex flex-col items-end gap-0.5">
                        {/* Mini horizontal bar for impressions */}
                        <div className="h-1.5 rounded-full bg-orange-200" style={{ width: '60px' }}>
                          <div
                            className="h-full rounded-full bg-orange-500"
                            style={{ width: `${Math.round((imp / maxImp) * 100)}%` }}
                          />
                        </div>
                        <span className="text-gray-700">{fmt(imp)}</span>
                        {(wins > 0 || dirs > 0) && (
                          <span className="text-gray-400 text-xs">
                            {wins > 0 ? `▲${fmt(wins)}` : ''}{wins > 0 && dirs > 0 ? ' ' : ''}{dirs > 0 ? `→${fmt(dirs)}` : ''}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-gray-400">
        ▲ poll wins · → directions taps · main figure = search impressions
      </p>
    </div>
  );
}

// ── main tab ─────────────────────────────────────────────────────────────────

export default function ReceiptsTab() {
  const [funnel, setFunnel] = useState(null);
  const [trend, setTrend] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // week_start: empty = brain defaults to previous complete IST week
  const [weekStart, setWeekStart] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setFunnel(null);
    setTrend(null);

    const funnelParams = weekStart ? { week_start: weekStart } : {};

    Promise.all([
      getReceiptFunnel(funnelParams),
      getAreaWeeklyTrend({ weeks: 8 }),
    ])
      .then(([f, t]) => {
        if (!cancelled) {
          setFunnel(f);
          setTrend(t);
        }
      })
      .catch(() => {
        if (!cancelled) setError('Could not load — the finder analytics service may be unavailable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [weekStart]);

  return (
    <div className="max-w-4xl space-y-6">
      {/* Week picker */}
      <div className="flex items-center gap-3">
        <label className="text-sm font-medium text-gray-700">Week start (Monday)</label>
        <input
          type="date"
          value={weekStart}
          onChange={(e) => setWeekStart(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-orange-500"
        />
        {weekStart && (
          <button
            onClick={() => setWeekStart('')}
            className="text-sm text-gray-500 hover:text-gray-800"
          >
            Reset to last week
          </button>
        )}
      </div>

      {loading && (
        <div className="flex h-40 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          {error}
        </div>
      )}

      {!loading && !error && (
        <>
          {/* Receipt funnel */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
              Receipt Funnel
            </h2>
            <FunnelSection data={funnel} />
          </section>

          {/* Per-area trend */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
              Per-Area Weekly Trend (last 8 weeks)
            </h2>
            <AreaTrendSection data={trend} />
          </section>
        </>
      )}
    </div>
  );
}
