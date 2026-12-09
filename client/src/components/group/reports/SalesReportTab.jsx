import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupSalesReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import {
  inr, num, Panel, SectionTitle, StatBand, CompareBars, LedgerTable, ExportBar, LoadingState, ErrorState,
} from './ui.jsx';

const VIEWS = [
  { key: 'summary', label: 'Summary' },
  { key: 'trend', label: 'Trend' },
  { key: 'hourly', label: 'Hourly' },
  { key: 'items', label: 'Items' },
  { key: 'category', label: 'Category' },
  { key: 'payments', label: 'Payments' },
  { key: 'channels', label: 'Channels' },
];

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

// ── combined views ────────────────────────────────────────────────────────────
function SummaryView({ combined }) {
  const c = combined || {};
  return (
    <StatBand
      hero={{ label: 'Net sales', value: inr(c.netSales), sub: `${num(c.orders)} orders · avg ${inr(c.aov)}` }}
      stats={[
        { label: 'Orders', value: num(c.orders) },
        { label: 'Avg / order', value: inr(c.aov) },
        { label: 'Discounts', value: inr(c.discounts) },
        { label: 'Item sales', value: inr(c.itemSales) },
        { label: 'Cancelled', value: num(c.cancelled), sub: inr(c.cancelledAmount) },
      ]}
    />
  );
}

function TableView({ title, hint, head, right, mono, rows, empty }) {
  return (
    <Panel>
      <SectionTitle hint={hint}>{title}</SectionTitle>
      <LedgerTable head={head} right={right} mono={mono} rows={rows} empty={empty} />
    </Panel>
  );
}

function TrendView({ combined }) {
  const series = combined?.series || [];
  return <TableView title="Sales over time" head={['Period', 'Orders', 'Net sales']} right={[1, 2]} mono={[1, 2]}
    rows={series.map((s) => [s.bucket, num(s.orders), inr(s.netSales)])} empty="No sales in this window yet." />;
}
function HourlyView({ combined }) {
  const hourly = (combined?.hourly || []).filter((h) => h.orders > 0 || h.netSales > 0);
  return <TableView title="Sales by hour" hint="When the chain is busiest — across all branches." head={['Hour', 'Orders', 'Net sales']} right={[1, 2]} mono={[1, 2]}
    rows={hourly.map((h) => [`${String(h.hour).padStart(2, '0')}:00`, num(h.orders), inr(h.netSales)])} empty="No orders recorded by hour." />;
}
function ItemsView({ combined }) {
  const items = combined?.items || [];
  return <TableView title="Top items across the chain" head={['Item', 'Qty', 'Revenue']} right={[1, 2]} mono={[1, 2]}
    rows={items.map((i) => [i.name, num(i.qty), inr(i.revenue)])} empty="No item sales in this window." />;
}
function CategoryView({ combined }) {
  const categories = combined?.categories || [];
  return <TableView title="Sales by category" head={['Category', 'Qty', 'Revenue']} right={[1, 2]} mono={[1, 2]}
    rows={categories.map((c) => [c.category, num(c.qty), inr(c.revenue)])} empty="No categorised sales yet." />;
}
function PaymentsView({ combined }) {
  const payments = combined?.payments || [];
  return <TableView title="How the chain got paid" head={['Method', 'Orders', 'Revenue']} right={[1, 2]} mono={[1, 2]}
    rows={payments.map((p) => [String(p.method || '').toUpperCase(), num(p.orders), inr(p.revenue)])} empty="No payments recorded." />;
}
function ChannelsView({ combined }) {
  const byChannel = combined?.byChannel || [];
  const bySource = combined?.bySource || [];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Panel>
        <SectionTitle>By channel</SectionTitle>
        <LedgerTable head={['Channel', 'Orders', 'Revenue']} right={[1, 2]} mono={[1, 2]} rows={byChannel.map((c) => [c.channel, num(c.orders), inr(c.revenue)])} empty="No channel data." />
      </Panel>
      <Panel>
        <SectionTitle>By source</SectionTitle>
        <LedgerTable head={['Source', 'Orders', 'Revenue']} right={[1, 2]} mono={[1, 2]} rows={bySource.map((s) => [s.source, num(s.orders), inr(s.revenue)])} empty="No source data." />
      </Panel>
    </div>
  );
}

// per-branch metric reducer (kept from the original data contract)
function branchMetrics(type, data) {
  if (!data) return { sales: 0, orders: 0 };
  if (type === 'summary') return { sales: data.netSales, orders: data.orders };
  const sum = (arr, k) => (arr || []).reduce((s, x) => s + (x[k] || 0), 0);
  if (type === 'trend') return { sales: sum(data.series, 'netSales'), orders: sum(data.series, 'orders') };
  if (type === 'hourly') return { sales: sum(data.hourly, 'netSales'), orders: sum(data.hourly, 'orders') };
  if (type === 'items') return { sales: sum(data.items, 'revenue'), orders: 0 };
  if (type === 'category') return { sales: sum(data.categories, 'revenue'), orders: 0 };
  if (type === 'payments') return { sales: sum(data.payments, 'revenue'), orders: sum(data.payments, 'orders') };
  if (type === 'channels') return { sales: sum(data.byChannel, 'revenue'), orders: sum(data.byChannel, 'orders') };
  return { sales: 0, orders: 0 };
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
        user: { role: r.role || 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId, modulePerms: r.modulePerms || [] },
        restaurantId: r.restaurantId, name: r.branchName || branch.name, access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Couldn’t open that branch.');
    }
  };

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      setPayload(await getGroupSalesReport(view, range.from, range.to));
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const combined = payload?.combined;
  const branches = payload?.branches || [];
  const handleExport = (format) => window.open(groupReportExportUrl('sales', { from: range.from, to: range.to, format, type: view }), '_blank');

  const compareRows = branches.map((b) => {
    const m = branchMetrics(view, b.data);
    return { id: b.restaurantId, name: b.name, value: m.sales, valueLabel: inr(m.sales), secondary: m.orders > 0 ? `${num(m.orders)} ord` : null, access: b.access, live: b.live, _b: b };
  });

  return (
    <div className="space-y-4">
      {/* view selector + export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-ledger-line bg-ledger-card p-0.5 shadow-ledger">
          {VIEWS.map((v) => {
            const on = view === v.key;
            return (
              <button key={v.key} type="button"
                onClick={() => { if (v.key !== view) { setPayload(null); setView(v.key); } }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${on ? 'bg-ledger-ink text-white shadow-sm' : 'text-ledger-muted hover:text-ledger-ink'}`}>
                <ViewIcon view={v.key} />{v.label}
              </button>
            );
          })}
        </div>
        <ExportBar onExport={handleExport} />
      </div>

      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}

      {!loading && !error && payload && (
        <div className="space-y-4">
          {view === 'summary' && <SummaryView combined={combined} />}
          {view === 'trend' && <TrendView combined={combined} />}
          {view === 'hourly' && <HourlyView combined={combined} />}
          {view === 'items' && <ItemsView combined={combined} />}
          {view === 'category' && <CategoryView combined={combined} />}
          {view === 'payments' && <PaymentsView combined={combined} />}
          {view === 'channels' && <ChannelsView combined={combined} />}

          <Panel>
            <SectionTitle hint="Share of the metric above. Hover a branch to open its full report.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>
        </div>
      )}
    </div>
  );
}
