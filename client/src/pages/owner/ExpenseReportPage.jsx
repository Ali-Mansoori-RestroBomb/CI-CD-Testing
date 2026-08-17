import { useState, useEffect } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { expensesSummary } from '../../api/expenses.js';
import { downloadCsv } from '../../utils/downloadCsv.js';

// ── date helpers ─────────────────────────────────────────────────────────────
const ymd = (d) => d.toISOString().slice(0, 10);

function firstOfMonth() {
  const n = new Date();
  return ymd(new Date(n.getFullYear(), n.getMonth(), 1));
}
function today() {
  return ymd(new Date());
}

// ── formatting ────────────────────────────────────────────────────────────────
function fmt(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function pct(part, total) {
  if (!total) return '—';
  return `${((part / total) * 100).toFixed(1)}%`;
}

// ── friendly labels ───────────────────────────────────────────────────────────
const MODE_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', manual: 'Manual' };
const TYPE_LABEL = { expense: 'Expense', withdrawal: 'Withdrawal' };
function labelMode(k) { return MODE_LABEL[k] || k; }
function labelType(k) { return TYPE_LABEL[k] || k; }

// ── CSV builder ───────────────────────────────────────────────────────────────
function buildCsv(summary, from, to) {
  const lines = [
    `Expense Report,${from} to ${to}`,
    '',
    'section,label,amount,count',
  ];

  (summary.byCategory || []).forEach((r) => {
    lines.push(`By Category,${r.name},${r.total},${r.count}`);
  });

  Object.entries(summary.byMode || {}).forEach(([k, v]) => {
    lines.push(`By Payment Mode,${labelMode(k)},${v.total},${v.count}`);
  });

  Object.entries(summary.byType || {}).forEach(([k, v]) => {
    lines.push(`By Type,${labelType(k)},${v.total},${v.count}`);
  });

  (summary.bySpentBy || []).forEach((r) => {
    lines.push(`Top Spenders,${r.name},${r.total},${r.count}`);
  });

  return lines.join('\n');
}

// ── sub-components ────────────────────────────────────────────────────────────

function SectionCard({ title, children }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="px-4 py-3 border-b border-gray-100">
        <h3 className="text-sm font-semibold text-gray-700">{title}</h3>
      </div>
      <div className="divide-y divide-gray-100">{children}</div>
    </div>
  );
}

function TableRow({ label, amount, count, total }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors">
      <span className="text-sm text-gray-700 flex-1 min-w-0 truncate" title={label}>{label}</span>
      <span className="flex items-center gap-3 shrink-0 text-right">
        <span className="text-xs text-gray-400 tabular-nums whitespace-nowrap">{count} txn{count !== 1 ? 's' : ''}</span>
        <span className="text-xs text-gray-400 tabular-nums w-12 text-right whitespace-nowrap">{pct(amount, total)}</span>
        <span className="text-sm font-medium text-gray-900 tabular-nums w-24 text-right whitespace-nowrap">{fmt(amount)}</span>
      </span>
    </div>
  );
}

function EmptyRow({ label = 'No data for this period' }) {
  return (
    <div className="px-4 py-4 text-sm text-gray-400 text-center">{label}</div>
  );
}

// ── main page ─────────────────────────────────────────────────────────────────
const PRESETS = [
  { id: 'thisMonth', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'custom', label: 'Custom' },
];

function presetRange(id) {
  const n = new Date();
  const y = n.getFullYear();
  const m = n.getMonth();
  if (id === 'thisMonth') return { from: ymd(new Date(y, m, 1)), to: today() };
  if (id === 'lastMonth') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  return null;
}

export default function ExpenseReportPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [preset, setPreset] = useState('thisMonth');
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  function applyPreset(id) {
    setPreset(id);
    if (id !== 'custom') {
      const r = presetRange(id);
      if (r) { setFrom(r.from); setTo(r.to); }
    }
  }

  useEffect(() => {
    if (!restaurantId || !from || !to) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    expensesSummary(restaurantId, { from, to })
      .then(({ data }) => { if (!cancelled) setSummary(data); })
      .catch((e) => { if (!cancelled) { setError(e?.response?.data?.error || e.message); setSummary(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [restaurantId, from, to]);

  function handleExportCsv() {
    if (!summary) return;
    const text = buildCsv(summary, from, to);
    downloadCsv(`expense-report-${from}-to-${to}.csv`, text);
  }

  const grandTotal = summary?.total || 0;
  const grandCount = summary?.count || 0;

  return (
    <div className="space-y-5">
      {/* ── Header row: presets + date range ── */}
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => applyPreset(p.id)}
            className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
              preset === p.id
                ? 'bg-primary-600 text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            {p.label}
          </button>
        ))}
        {preset === 'custom' && (
          <span className="flex items-center gap-1.5 text-sm">
            <input
              type="date"
              value={from}
              max={today()}
              onChange={(e) => setFrom(e.target.value)}
              className="border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <span className="text-gray-500">to</span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              max={today()}
              onChange={(e) => setTo(e.target.value)}
              className="border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </span>
        )}
        <div className="ml-auto">
          <button
            onClick={handleExportCsv}
            disabled={!summary || loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium text-primary-600 border border-primary-200 hover:bg-primary-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {/* download icon */}
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Export CSV
          </button>
        </div>
      </div>

      {/* ── State feedback ── */}
      {loading && (
        <div className="text-sm text-gray-500 flex items-center gap-2">
          <div className="h-4 w-4 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
          Loading…
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* ── Grand total hero card + breakdown sections (only when there is data) ── */}
      {summary && !loading && grandCount > 0 && (
        <>
          <div className="bg-white rounded-xl border border-gray-200 px-5 py-4 flex items-center justify-between max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
            <div>
              <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Total Expenses</p>
              <p className="mt-1 text-3xl font-bold text-gray-900 tabular-nums tracking-tight max-md:text-2xl">{fmt(grandTotal)}</p>
              <p className="mt-0.5 text-sm text-gray-400">
                {grandCount} transaction{grandCount !== 1 ? 's' : ''} · {from} to {to}
              </p>
            </div>
            <div aria-hidden="true" className="text-gray-200">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
              </svg>
            </div>
          </div>

          {/* ── Four breakdown sections ── */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* By category */}
            <SectionCard title="By Category">
              {summary.byCategory?.length ? (
                summary.byCategory.map((r) => (
                  <TableRow key={r.categoryId ?? r.name} label={r.name} amount={r.total} count={r.count} total={grandTotal} />
                ))
              ) : <EmptyRow />}
            </SectionCard>

            {/* By payment mode */}
            <SectionCard title="By Payment Mode">
              {Object.entries(summary.byMode || {}).length ? (
                Object.entries(summary.byMode).map(([k, v]) => (
                  <TableRow key={k} label={labelMode(k)} amount={v.total} count={v.count} total={grandTotal} />
                ))
              ) : <EmptyRow />}
            </SectionCard>

            {/* By type */}
            <SectionCard title="By Type">
              {Object.entries(summary.byType || {}).length ? (
                Object.entries(summary.byType).map(([k, v]) => (
                  <TableRow key={k} label={labelType(k)} amount={v.total} count={v.count} total={grandTotal} />
                ))
              ) : <EmptyRow />}
            </SectionCard>

            {/* Top spenders */}
            <SectionCard title="Top Spenders">
              {summary.bySpentBy?.length ? (
                summary.bySpentBy.map((r, i) => (
                  <TableRow key={r.staffId ?? `${r.name}-${i}`} label={r.name} amount={r.total} count={r.count} total={grandTotal} />
                ))
              ) : <EmptyRow />}
            </SectionCard>
          </div>
        </>
      )}

      {/* ── Empty state (no data but fetch succeeded) ── */}
      {summary && !loading && grandCount === 0 && (
        <p className="text-sm text-gray-400 text-center py-8">No approved expenses found for this period.</p>
      )}
    </div>
  );
}
