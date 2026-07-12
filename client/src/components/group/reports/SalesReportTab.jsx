import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupSalesReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const VIEWS = [
  { key: 'summary', label: 'Summary' },
  { key: 'trend', label: 'Trend' },
  { key: 'hourly', label: 'Hourly' },
  { key: 'items', label: 'Items' },
  { key: 'category', label: 'Category' },
  { key: 'payments', label: 'Payments' },
  { key: 'channels', label: 'Channels' },
];

function Kpi({ label, value, sub, hero }) {
  return (
    <div className={`rounded-xl border p-4 ${hero ? 'border-primary-200 bg-primary-50/50' : 'border-gray-200 bg-white'}`}>
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 font-semibold tabular-nums ${hero ? 'text-2xl text-primary-700' : 'text-lg text-gray-900'}`}>{value}</div>
      {sub != null && <div className="mt-0.5 text-xs text-gray-400">{sub}</div>}
    </div>
  );
}

function Table({ head, rows, right = [] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>{head.map((h, i) => <th key={i} className={`px-3 py-2 font-medium ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-gray-50">
              {r.map((c, j) => <td key={j} className={`px-3 py-2 ${right.includes(j) ? 'text-right tabular-nums' : ''}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ViewIcon({ view }) {
  const common = { viewBox: '0 0 20 20', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  switch (view) {
    case 'summary': return <svg {...common}><path d="M3 15l4-5 3 3 6-8" /><path d="M13 5h3v3" /></svg>;
    case 'trend': return <svg {...common}><path d="M3 16h14M3 16l4-6 3 2 5-7" /></svg>;
    case 'hourly': return <svg {...common}><circle cx="10" cy="10" r="7" /><path d="M10 6v4l3 2" /></svg>;
    case 'items': return <svg {...common}><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M3 8h14" /></svg>;
    case 'category': return <svg {...common}><path d="M10 3v7l6 3.5A7 7 0 1 1 10 3z" /></svg>;
    case 'payments': return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" /></svg>;
    case 'channels': return <svg {...common}><circle cx="5" cy="6" r="2" /><circle cx="15" cy="6" r="2" /><circle cx="10" cy="15" r="2" /><path d="M5 8l5 5M15 8l-5 5" /></svg>;
    default: return null;
  }
}

function SummaryView({ combined }) {
  const c = combined || {};
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Kpi label="Net sales" value={inr(c.netSales)} hero />
      <Kpi label="Orders" value={c.orders ?? 0} />
      <Kpi label="Avg/order" value={inr(c.aov)} />
      <Kpi label="Discounts" value={inr(c.discounts)} />
      <Kpi label="Item sales" value={inr(c.itemSales)} />
      <Kpi label="Cancelled" value={c.cancelled ?? 0} sub={inr(c.cancelledAmount)} />
    </div>
  );
}

function TrendView({ combined }) {
  const series = combined?.series || [];
  return <Table head={['Period', 'Orders', 'Net sales']} right={[1, 2]} rows={series.map((s) => [s.bucket, s.orders, inr(s.netSales)])} />;
}

function HourlyView({ combined }) {
  const hourly = (combined?.hourly || []).filter((h) => h.orders > 0 || h.netSales > 0);
  return <Table head={['Hour', 'Orders', 'Net sales']} right={[1, 2]} rows={hourly.map((h) => [`${String(h.hour).padStart(2, '0')}:00`, h.orders, inr(h.netSales)])} />;
}

function ItemsView({ combined }) {
  const items = combined?.items || [];
  return <Table head={['Item', 'Qty', 'Revenue']} right={[1, 2]} rows={items.map((i) => [i.name, i.qty, inr(i.revenue)])} />;
}

function CategoryView({ combined }) {
  const categories = combined?.categories || [];
  return <Table head={['Category', 'Qty', 'Revenue']} right={[1, 2]} rows={categories.map((c) => [c.category, c.qty, inr(c.revenue)])} />;
}

function PaymentsView({ combined }) {
  const payments = combined?.payments || [];
  return <Table head={['Method', 'Orders', 'Revenue']} right={[1, 2]} rows={payments.map((p) => [String(p.method || '').toUpperCase(), p.orders, inr(p.revenue)])} />;
}

function ChannelsView({ combined }) {
  const byChannel = combined?.byChannel || [];
  const bySource = combined?.bySource || [];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By channel</div>
        <Table head={['Channel', 'Orders', 'Revenue']} right={[1, 2]} rows={byChannel.map((c) => [c.channel, c.orders, inr(c.revenue)])} />
      </div>
      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By source</div>
        <Table head={['Source', 'Orders', 'Revenue']} right={[1, 2]} rows={bySource.map((s) => [s.source, s.orders, inr(s.revenue)])} />
      </div>
    </div>
  );
}

function branchMetrics(type, data) {
  if (!data) return { sales: 0, orders: 0 };
  if (type === 'summary') return { sales: data.netSales, orders: data.orders };
  if (type === 'trend') {
    const series = data.series || [];
    return { sales: series.reduce((s, p) => s + (p.netSales || 0), 0), orders: series.reduce((s, p) => s + (p.orders || 0), 0) };
  }
  if (type === 'hourly') {
    const hourly = data.hourly || [];
    return { sales: hourly.reduce((s, p) => s + (p.netSales || 0), 0), orders: hourly.reduce((s, p) => s + (p.orders || 0), 0) };
  }
  if (type === 'items') {
    const items = data.items || [];
    return { sales: items.reduce((s, i) => s + (i.revenue || 0), 0), orders: 0 };
  }
  if (type === 'category') {
    const categories = data.categories || [];
    return { sales: categories.reduce((s, c) => s + (c.revenue || 0), 0), orders: 0 };
  }
  if (type === 'payments') {
    const payments = data.payments || [];
    return { sales: payments.reduce((s, p) => s + (p.revenue || 0), 0), orders: payments.reduce((s, p) => s + (p.orders || 0), 0) };
  }
  if (type === 'channels') {
    const byChannel = data.byChannel || [];
    return { sales: byChannel.reduce((s, c) => s + (c.revenue || 0), 0), orders: byChannel.reduce((s, c) => s + (c.orders || 0), 0) };
  }
  return { sales: 0, orders: 0 };
}

function ExportIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v9M10 12l-3-3M10 12l3-3" /><path d="M4 14v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
    </svg>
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

function OpenIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="10" cy="10" r="2" />
    </svg>
  );
}

function BranchComparison({ view, branches, onOpen }) {
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
      <div className="overflow-x-auto rounded-lg border border-gray-200">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Branch</th>
              <th className="px-3 py-2 text-right font-medium">Sales</th>
              <th className="px-3 py-2 text-right font-medium">Orders</th>
              <th className="px-3 py-2 text-left font-medium">Access</th>
              <th className="px-3 py-2 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(branches || []).length === 0 && (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>
            )}
            {(branches || []).map((b) => {
              const m = branchMetrics(view, b.data);
              return (
                <tr key={b.restaurantId} className="hover:bg-gray-50">
                  <td className="px-3 py-2">{b.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(m.sales)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.orders}</td>
                  <td className="px-3 py-2">{b.access}</td>
                  <td className="px-3 py-2 text-right">
                    <button type="button" onClick={() => onOpen(b)}
                      className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
                      <OpenIcon />View full report
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function SalesReportTab({ range }) {
  const navigate = useNavigate();
  const [view, setView] = useState('summary');
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupSalesReport(view, range.from, range.to);
      setPayload(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const combined = payload?.combined;
  const branches = payload?.branches || [];

  const handleExport = (format) => {
    window.open(groupReportExportUrl('sales', { from: range.from, to: range.to, format, type: view }), '_blank');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
          {VIEWS.map((v) => {
            const on = view === v.key;
            return (
              <button key={v.key} type="button"
                onClick={() => { if (v.key !== view) { setPayload(null); setView(v.key); } }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-900'}`}>
                <ViewIcon view={v.key} />{v.label}
              </button>
            );
          })}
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
          {view === 'summary' && <SummaryView combined={combined} />}
          {view === 'trend' && <TrendView combined={combined} />}
          {view === 'hourly' && <HourlyView combined={combined} />}
          {view === 'items' && <ItemsView combined={combined} />}
          {view === 'category' && <CategoryView combined={combined} />}
          {view === 'payments' && <PaymentsView combined={combined} />}
          {view === 'channels' && <ChannelsView combined={combined} />}

          <BranchComparison view={view} branches={branches} onOpen={openBranch} />
        </div>
      )}
    </div>
  );
}
