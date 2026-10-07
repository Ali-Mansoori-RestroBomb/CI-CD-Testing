import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import { billsConfig, listBills, createBill } from '../../../../../api/billsV2.js';
import BillSheet from './BillSheet.jsx';

const TABS = [
  ['all', 'All', null],
  ['review', 'To review', 'draft,extracting,review,failed'],
  ['posted', 'Posted', 'posted'],
  ['voided', 'Voided', 'voided'],
];
const STATUS_LABEL = { draft: 'Draft', extracting: 'Reading…', review: 'To review', failed: 'Could not read', posted: 'Posted', voided: 'Voided' };
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

/** Supplier bills list (spec §8 #5/#6). `?bill=<id>` opens a bill (stock history and PO timeline link here). */
export default function BillsPage() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('all');
  const [bills, setBills] = useState([]);
  const [config, setConfig] = useState({ extractionEnabled: false });
  const [error, setError] = useState('');
  const openId = params.get('bill');
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    if (!rid) return;
    const status = TABS.find(([k]) => k === tab)[2];
    listBills(rid, status ? { status } : {})
      .then(({ data }) => { setBills(data?.bills || []); setError(''); })
      .catch(() => setError('Could not load bills'));
  }, [rid, tab]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (rid) billsConfig(rid).then(({ data }) => setConfig(data || {})).catch(() => {}); }, [rid]);

  const open = (id) => setParams(id ? { bill: id } : {});
  const close = () => { setCreating(false); open(null); };

  return (
    <div className="mx-auto max-w-3xl p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <Link to="/inventory/stock" className="text-sm text-slate-500">← All stock</Link>
          <h1 className="text-xl font-semibold">Bills</h1>
        </div>
        <div className="flex gap-2">
          {config.extractionEnabled && (
            <button type="button" onClick={async () => {
              try { const { data } = await createBill(rid, { source: 'upload' }); load(); open(data.bill._id); }
              catch { setError('Could not start an upload'); }
            }} className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm">Upload bill</button>
          )}
          <button type="button" onClick={() => setCreating(true)} className="min-h-[44px] rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white">Add bill</button>
        </div>
      </div>

      <div role="tablist" aria-label="Bill status" className="mb-3 flex gap-1 overflow-x-auto">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={`min-h-[44px] rounded-full px-3 text-sm ${tab === k ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>{label}</button>
        ))}
      </div>

      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {bills.length === 0 && !error && <p className="text-sm text-slate-500">No bills yet.</p>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {bills.map((b) => (
          <li key={b._id}>
            <button type="button" onClick={() => open(b._id)} className="flex min-h-[56px] w-full items-center justify-between px-3 py-2 text-left">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{b.supplierName || b.supplierNameRaw || 'Supplier not set'}</span>
                <span className="block text-xs text-slate-500"><span>{b.invoiceNumber || '(no number)'}</span> <span>{day(b.invoiceDate)}</span></span>
              </span>
              <span className="text-right">
                <span className="block text-sm tabular-nums">{money(b.totals?.grandTotal)}</span>
                <span className="block text-xs text-slate-500">
                  {STATUS_LABEL[b.status] || b.status}
                  {b.status === 'posted' && b.payment && (b.payment.outstanding > 0 ? ` · ${money(b.payment.outstanding)} to pay` : ' · Paid')}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {(creating || openId) && (
        <BillSheet rid={rid} billId={creating ? null : openId} onClose={close} onChanged={load} extractionEnabled={!!config.extractionEnabled} />
      )}
    </div>
  );
}
