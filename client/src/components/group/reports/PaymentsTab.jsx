import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupPaymentsReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const METHOD_LABELS = { cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', unpaid: 'Unpaid' };
const SOURCE_LABELS = { direct: 'Direct', swiggy: 'Swiggy', zomato: 'Zomato', other: 'Other' };

function PaymentIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" />
    </svg>
  );
}

function ExportIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v9M10 12l-3-3M10 12l3-3" /><path d="M4 14v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
    </svg>
  );
}

function ViewIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="10" cy="10" r="2" />
    </svg>
  );
}

function Kpi({ label, value, sub, hero }) {
  return (
    <div className={`rounded-xl border p-4 ${hero ? 'border-primary-200 bg-primary-50/50' : 'border-gray-200 bg-white'}`}>
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 font-semibold tabular-nums ${hero ? 'text-2xl text-primary-700' : 'text-lg text-gray-900'}`}>{value}</div>
      {sub != null && <div className="mt-0.5 text-xs text-gray-400">{sub}</div>}
    </div>
  );
}

function ExportButtons({ onExport }) {
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" onClick={() => onExport('csv')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export CSV
      </button>
      <button type="button" onClick={() => onExport('pdf')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export PDF
      </button>
    </div>
  );
}

function MethodSplit({ byMethod }) {
  const rows = Object.entries(METHOD_LABELS).map(([key, label]) => {
    const m = byMethod?.[key] || { orders: 0, revenue: 0 };
    return [label, m.orders ?? 0, inr(m.revenue)];
  });
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Method</th>
            <th className="px-3 py-2 text-right font-medium">Orders</th>
            <th className="px-3 py-2 text-right font-medium">Revenue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-gray-50">
              <td className="px-3 py-2">{r[0]}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r[1]}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r[2]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SourceSplit({ bySource }) {
  const rows = Object.entries(SOURCE_LABELS).map(([key, label]) => {
    const s = bySource?.[key] || { orders: 0, revenue: 0 };
    return [label, s.orders ?? 0, inr(s.revenue)];
  });
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Source</th>
            <th className="px-3 py-2 text-right font-medium">Orders</th>
            <th className="px-3 py-2 text-right font-medium">Revenue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-gray-50">
              <td className="px-3 py-2">{r[0]}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r[1]}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r[2]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BranchTable({ branches, onOpen }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Branch</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 text-right font-medium">Aggregator %</th>
            <th className="px-3 py-2 text-right font-medium">Unsettled</th>
            <th className="px-3 py-2 text-right font-medium">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {(branches || []).length === 0 && (
            <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>
          )}
          {(branches || []).map((b) => (
            <tr key={b.restaurantId} className="hover:bg-gray-50">
              <td className="px-3 py-2">{b.name}</td>
              <td className="px-3 py-2 text-right tabular-nums">{inr(b.total)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{(b.aggregatorSharePct ?? 0).toFixed(1)}%</td>
              <td className="px-3 py-2 text-right tabular-nums">{b.unsettledCount ?? 0} · {inr(b.unsettledAmount)}</td>
              <td className="px-3 py-2 text-right">
                <button type="button" onClick={() => onOpen(b)}
                  className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
                  <ViewIcon />View full report
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PaymentsTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupPaymentsReport(range.from, range.to);
      setPayload(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const openBranch = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId },
        restaurantId: r.restaurantId,
        name: r.branchName || branch.name,
        access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Failed to enter branch');
    }
  };

  const handleExport = (format) => {
    window.open(groupReportExportUrl('payments', { from: range.from, to: range.to, format }), '_blank');
  };

  const c = payload?.combined || {};

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
          <PaymentIcon />Payments
        </div>
        <ExportButtons onExport={handleExport} />
      </div>

      {payload?.range && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <span className="font-medium text-gray-700">{payload.range.from}</span>
          <span className="text-gray-300">→</span>
          <span className="font-medium text-gray-700">{payload.range.to}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && payload && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi label="Total revenue" value={inr(c.total)} hero />
            <Kpi label="Aggregator share" value={`${(c.aggregatorSharePct ?? 0).toFixed(1)}%`} />
            <Kpi label="Unsettled" value={c.unsettledCount ?? 0} sub={inr(c.unsettledAmount)} />
            <Kpi label="Cash" value={inr(c.byMethod?.cash?.revenue)} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <div className="mb-1 text-sm font-medium text-gray-700">By method</div>
              <MethodSplit byMethod={c.byMethod} />
            </div>
            <div>
              <div className="mb-1 text-sm font-medium text-gray-700">By source</div>
              <SourceSplit bySource={c.bySource} />
            </div>
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
            <BranchTable branches={payload.branches} onOpen={openBranch} />
          </div>
        </div>
      )}
    </div>
  );
}
