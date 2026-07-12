import { useState, useEffect, useCallback } from 'react';
import { getGroupSalesReport, getGroupExpenseReport } from '../../api/group.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];

function presetRange(key) {
  const now = new Date();
  if (key === 'today') {
    const s = ymd(now);
    return { from: s, to: s };
  }
  if (key === 'week') {
    const day = now.getDay(); // 0 = Sunday
    const diffToMonday = day === 0 ? 6 : day - 1;
    const start = new Date(now);
    start.setDate(now.getDate() - diffToMonday);
    return { from: ymd(start), to: ymd(now) };
  }
  // month
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: ymd(start), to: ymd(now) };
}

function TabIcon({ tab }) {
  if (tab === 'sales') {
    return (
      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 15l4-5 3 3 6-8" /><path d="M13 5h3v3" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="14" height="12" rx="2" /><path d="M3 8h14M7 3v3M13 3v3" />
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

function SalesView({ d }) {
  const t = d.totals || {};
  const branches = d.branches || [];
  const topItems = d.topItems || [];
  const payments = d.byPayment || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Sales" value={inr(t.sales)} hero />
        <Kpi label="Orders" value={t.orders ?? 0} />
        <Kpi label="Avg/order" value={inr(t.avgOrderValue)} />
        <Kpi label="Branches" value={t.branchCount ?? branches.length} />
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
        <Table
          head={['Branch', 'Sales', 'Orders', 'Avg']}
          right={[1, 2, 3]}
          rows={branches.map((b) => [b.name, inr(b.sales), b.orders, inr(b.avgOrderValue)])}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-medium text-gray-700">Top items</div>
          <Table
            head={['Item', 'Qty', 'Sales']}
            right={[1, 2]}
            rows={topItems.map((i) => [i.name, i.qty, inr(i.sales)])}
          />
        </div>
        <div>
          <div className="mb-1 text-sm font-medium text-gray-700">Payment split</div>
          <Table
            head={['Method', 'Orders', 'Revenue']}
            right={[1, 2]}
            rows={['cash', 'upi', 'card'].filter((k) => payments[k]).map((k) => [k.toUpperCase(), payments[k].orders, inr(payments[k].revenue)])}
          />
        </div>
      </div>
    </div>
  );
}

function ExpensesView({ d }) {
  const t = d.totals || {};
  const branches = d.branches || [];
  const byMode = d.byPaymentMode || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Kpi label="Expense" value={inr(t.expense)} hero />
        <Kpi label="Withdrawal" value={inr(t.withdrawal)} />
        <Kpi label="Deposit" value={inr(t.deposit)} />
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
        <Table
          head={['Branch', 'Expense', 'Withdrawal', 'Deposit']}
          right={[1, 2, 3]}
          rows={branches.map((b) => [b.name, inr(b.expense), inr(b.withdrawal), inr(b.deposit)])}
        />
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By payment mode</div>
        <Table
          head={['Mode', 'Amount']}
          right={[1]}
          rows={['cash', 'upi', 'card', 'bank', 'credit'].filter((k) => byMode[k]).map((k) => [k.toUpperCase(), inr(byMode[k])])}
        />
      </div>
    </div>
  );
}

export default function GroupReports() {
  const [tab, setTab] = useState('sales');
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [customOpen, setCustomOpen] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const usingCustom = customOpen && custom.from && custom.to;
  const range = usingCustom ? custom : presetRange(preset);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = tab === 'sales'
        ? await getGroupSalesReport(range.from, range.to)
        : await getGroupExpenseReport(range.from, range.to);
      setData(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const pickPreset = (key) => { setCustomOpen(false); setCustom({ from: '', to: '' }); setPreset(key); };
  const datePill = (on) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? 'bg-primary-600 text-white shadow-sm' : 'bg-white text-gray-600 ring-1 ring-inset ring-gray-200 hover:bg-gray-50'}`;

  return (
    <div className="space-y-5 px-4 pb-8">
      <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
        {[['sales', 'Sales'], ['expenses', 'Expenses']].map(([key, label]) => {
          const on = tab === key;
          return (
            <button key={key} type="button"
              onClick={() => { if (key !== tab) { setData(null); setTab(key); } }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${on ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-900'}`}>
              <TabIcon tab={key} />{label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className={datePill(!customOpen && preset === p.key)}
              onClick={() => pickPreset(p.key)}>{p.label}</button>
          ))}
          <button type="button" onClick={() => setCustomOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 ${datePill(customOpen)}`}>
            <CalendarIcon />Custom
          </button>
        </div>
      </div>

      {customOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
          <span className="text-sm font-medium text-gray-600">Range</span>
          <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          <span className="text-sm text-gray-400">to</span>
          <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          {!usingCustom && <span className="text-xs text-gray-400">Pick both dates to apply</span>}
        </div>
      )}

      {data?.range && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <span className="font-medium text-gray-700">{data.range.from}</span>
          <span className="text-gray-300">→</span>
          <span className="font-medium text-gray-700">{data.range.to}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && data && (
        tab === 'sales' ? <SalesView d={data} /> : <ExpensesView d={data} />
      )}
    </div>
  );
}
