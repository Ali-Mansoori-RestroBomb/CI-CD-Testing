import { useState, useEffect, useCallback, Fragment } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchSalesReport, downloadSalesReportCsv } from '../../api/reports.js';

const TYPES = [
  { key: 'summary', label: 'Summary' },
  { key: 'trend', label: 'Trend' },
  { key: 'hourly', label: 'Hourly' },
  { key: 'items', label: 'Items' },
  { key: 'category', label: 'Categories' },
  { key: 'payments', label: 'Payments' },
  { key: 'channels', label: 'Channels' },
];
const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7', label: 'Last 7d' },
  { key: 'last_30', label: 'Last 30d' },
  { key: 'this_month', label: 'This month' },
];

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Kpi({ label, value, sub }) {
  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="text-lg font-semibold text-gray-900">{value}</div>
      {sub != null && <div className="text-xs text-gray-400">{sub}</div>}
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

function Chevron({ open }) {
  return (
    <svg viewBox="0 0 20 20" width="12" height="12" fill="currentColor" aria-hidden="true"
      className={`mr-1 inline-block text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`}>
      <path d="M7 5l6 5-6 5z" />
    </svg>
  );
}

/** Category rows that expand to reveal their items. */
function CategoryTable({ categories }) {
  const [open, setOpen] = useState({});
  const toggle = (c) => setOpen((o) => ({ ...o, [c]: !o[c] }));
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Category</th>
            <th className="px-3 py-2 text-right font-medium">Qty</th>
            <th className="px-3 py-2 text-right font-medium">Revenue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {categories.length === 0 && <tr><td colSpan={3} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>}
          {categories.map((c) => (
            <Fragment key={c.category}>
              <tr className="cursor-pointer hover:bg-gray-50" onClick={() => toggle(c.category)}>
                <td className="px-3 py-2 font-medium text-gray-900">
                  <Chevron open={!!open[c.category]} />{c.category}
                  <span className="ml-2 text-xs font-normal text-gray-400">{c.items?.length || 0} item{(c.items?.length || 0) !== 1 ? 's' : ''}</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{c.qty}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{inr(c.revenue)}</td>
              </tr>
              {open[c.category] && (c.items || []).map((i, j) => <ItemRow key={j} item={i} indent />)}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An item row that expands to its variants + add-ons. Used standalone (Items report)
 *  and nested inside a category (indent). Renders <tr>s into the parent <tbody>. */
function ItemRow({ item, indent = false }) {
  const [open, setOpen] = useState(false);
  const optCount = (item.variants?.length || 0) + (item.addons?.length || 0);
  const expandable = optCount > 0;
  const namePad = indent ? 'pl-9' : 'pl-3';
  const subPad = indent ? 'pl-16' : 'pl-9';
  return (
    <Fragment>
      <tr className={expandable ? 'cursor-pointer hover:bg-gray-50' : ''} onClick={expandable ? () => setOpen((o) => !o) : undefined}>
        <td className={`py-2 pr-3 text-gray-900 ${namePad}`}>
          {expandable ? <Chevron open={open} /> : <span className="mr-1 inline-block w-3" />}
          {item.name}
          {expandable && <span className="ml-2 text-xs text-gray-400">{optCount} option{optCount !== 1 ? 's' : ''}</span>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{item.qty}</td>
        <td className="px-3 py-2 text-right tabular-nums">{inr(item.revenue)}</td>
      </tr>
      {open && (item.variants || []).map((v, j) => (
        <tr key={`v${j}`} className="bg-gray-50/60 text-gray-600">
          <td className={`py-1.5 pr-3 ${subPad}`}><span className="text-gray-400">variant ·</span> {v.variant}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{v.qty}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{inr(v.revenue)}</td>
        </tr>
      ))}
      {open && (item.addons || []).map((a, j) => (
        <tr key={`a${j}`} className="bg-gray-50/60 text-gray-600">
          <td className={`py-1.5 pr-3 ${subPad}`}><span className="text-gray-400">add-on +</span> {a.label}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{a.qty}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{inr(a.revenue)}</td>
        </tr>
      ))}
    </Fragment>
  );
}

function SummaryView({ d }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Net sales" value={inr(d.netSales)} sub={`${d.orders} orders`} />
        <Kpi label="Item sales" value={inr(d.itemSales)} />
        <Kpi label="Discounts" value={inr(d.discounts)} />
        <Kpi label="Charges" value={inr(d.charges)} />
        <Kpi label="AOV" value={inr(d.aov)} />
        <Kpi label="Covers" value={d.covers} />
        <Kpi label="Round-off" value={inr(d.roundOff)} />
        <Kpi label="Cancelled" value={d.cancelled} sub={inr(d.cancelledAmount)} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-medium text-gray-700">By payment</div>
          <Table head={['Method', 'Revenue']} right={[1]} rows={Object.entries(d.byPayment).filter(([, v]) => v > 0).map(([k, v]) => [k.toUpperCase(), inr(v)])} />
        </div>
        <div>
          <div className="mb-1 text-sm font-medium text-gray-700">By channel</div>
          <Table head={['Channel', 'Orders', 'Revenue']} right={[1, 2]} rows={Object.entries(d.byChannel).map(([k, v]) => [k.replace('_', '-'), v.orders, inr(v.revenue)])} />
        </div>
      </div>
      <p className="text-xs text-gray-400">{d.note}</p>
    </div>
  );
}

export default function ReportsSalesPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [type, setType] = useState('summary');
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [granularity, setGranularity] = useState('day');
  const [data, setData] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const params = useCallback(() => {
    const p = custom.from && custom.to ? { from: custom.from, to: custom.to } : { preset };
    if (type === 'trend') p.granularity = granularity;
    return p;
  }, [custom, preset, type, granularity]);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    try {
      const res = await fetchSalesReport(restaurantId, type, params());
      setData(res.data); setMeta(res.meta);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally { setLoading(false); }
  }, [restaurantId, type, params]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    const hint = meta ? `${meta.from}-to-${meta.to}` : 'report';
    downloadSalesReportCsv(restaurantId, type, params(), hint).catch(() => setError('Export failed'));
  };

  const chip = (active) => `rounded-full px-3 py-1 text-sm ${active ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`;

  return (
    <div className="space-y-4 px-4 pb-8">
      {/* Report-type nav */}
      <div className="flex flex-wrap gap-2">
        {TYPES.map((t) => (
          <button key={t.key} type="button" className={chip(type === t.key)}
            onClick={() => { if (t.key !== type) { setData(null); setType(t.key); } }}>{t.label}</button>
        ))}
      </div>

      {/* Date range + export */}
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" className={chip(!custom.from && preset === p.key)}
            onClick={() => { setCustom({ from: '', to: '' }); setPreset(p.key); }}>{p.label}</button>
        ))}
        <span className="mx-1 text-gray-300">|</span>
        <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded border border-gray-300 px-2 py-1 text-sm" />
        <span className="text-gray-400">to</span>
        <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded border border-gray-300 px-2 py-1 text-sm" />
        {type === 'trend' && (
          <select value={granularity} onChange={(e) => setGranularity(e.target.value)} className="rounded border border-gray-300 px-2 py-1 text-sm">
            <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option>
          </select>
        )}
        <button type="button" onClick={exportCsv} className="ml-auto rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-gray-50">Export CSV</button>
      </div>

      {meta && <div className="text-sm text-gray-500">{meta.label} · {meta.days} day{meta.days > 1 ? 's' : ''}</div>}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && data && (
        <div>
          {type === 'summary' && data.byPayment && <SummaryView d={data} />}
          {type === 'trend' && <Table head={['Period', 'Orders', 'Net sales']} right={[1, 2]} rows={(data.series || []).map((s) => [s.bucket, s.orders, inr(s.netSales)])} />}
          {type === 'hourly' && <Table head={['Hour', 'Orders', 'Net sales']} right={[1, 2]} rows={(data.hourly || []).filter((h) => h.orders > 0).map((h) => [`${String(h.hour).padStart(2, '0')}:00`, h.orders, inr(h.netSales)])} />}
          {type === 'items' && (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(data.items || []).length === 0 && <tr><td colSpan={3} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>}
                    {(data.items || []).map((i, idx) => <ItemRow key={idx} item={i} />)}
                  </tbody>
                </table>
              </div>
              {data.eightySix?.length > 0 && <p className="text-xs text-amber-600">86 (sold out): {data.eightySix.map((x) => x.name).join(', ')}</p>}
            </div>
          )}
          {type === 'category' && <CategoryTable categories={data.categories || []} />}
          {type === 'payments' && <Table head={['Method', 'Orders', 'Revenue']} right={[1, 2]} rows={(data.payments || []).map((p) => [p.method.toUpperCase(), p.orders, inr(p.revenue)])} />}
          {type === 'channels' && (
            <div className="grid gap-4 md:grid-cols-2">
              <div><div className="mb-1 text-sm font-medium text-gray-700">By channel</div>
                <Table head={['Channel', 'Orders', 'Revenue']} right={[1, 2]} rows={(data.byChannel || []).map((c) => [c.channel.replace('_', '-'), c.orders, inr(c.revenue)])} /></div>
              <div><div className="mb-1 text-sm font-medium text-gray-700">By source (aggregators)</div>
                <Table head={['Source', 'Orders', 'Revenue']} right={[1, 2]} rows={(data.bySource || []).map((s) => [s.source, s.orders, inr(s.revenue)])} /></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
