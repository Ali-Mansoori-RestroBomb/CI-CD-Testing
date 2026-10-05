import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ingredientHistory } from '../../../../api/stockV2.js';
import { fmt } from './format.js';

const FILTERS = [['all', 'All', null], ['in', 'In', 'purchase'], ['out', 'Out', 'consumption'], ['waste', 'Waste', 'waste'], ['count', 'Counts', 'adjustment']];
const TYPE_LABEL = { purchase: 'Bought', consumption: 'Used', waste: 'Wasted', adjustment: 'Count / correction', production: 'Made' };
const PAGE = 20;
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
// A real minus sign reads better than a hyphen next to a number.
const signed = (q, unit) => `${q > 0 ? '+' : q < 0 ? '−' : ''}${fmt(Math.abs(q))} ${unit}`;

/** Per-item stock history with the bill behind each purchase (spec §8 #7). */
export default function IngredientHistory({ restaurantId, ingredientId, unit }) {
  const [filter, setFilter] = useState('all');
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  async function load({ before = null, append = false } = {}) {
    const type = FILTERS.find(([k]) => k === filter)[2];
    const mine = ++seq.current; // a newer request (filter switch) wins
    setLoading(true);
    try {
      const { data } = await ingredientHistory(restaurantId, ingredientId, { limit: PAGE, ...(type ? { type } : {}), ...(before ? { before } : {}) });
      if (mine !== seq.current) return;
      setRows((prev) => (append ? [...prev, ...(data?.rows || [])] : data?.rows || []));
      setCursor(data?.nextCursor || null);
      setError('');
    } catch {
      if (mine === seq.current) setError('Could not load history');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }

  useEffect(() => { load(); }, [restaurantId, ingredientId, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">History</p>
      <div className="mt-2 flex gap-1 overflow-x-auto">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                  className={`min-h-[36px] rounded-full px-3 text-xs ${filter === k ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>{label}</button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!error && !loading && rows.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing here yet.</p>}
      <ul className="mt-2 divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r._id} className="flex items-start justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p>{r.source?.kind === 'bill_void' ? 'Bill voided' : TYPE_LABEL[r.type] || r.type}</p>
              <p className="text-xs text-slate-500">{when(r.createdAt)}</p>
              {r.source?.billId ? (
                <Link to={`/inventory/bills?bill=${r.source.billId}`} className="mt-1 inline-block rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-800">{r.source.label}</Link>
              ) : r.source?.label ? (
                <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{r.source.label}</span>
              ) : null}
            </div>
            <span className={`shrink-0 tabular-nums ${r.quantity < 0 ? 'text-slate-700' : 'text-emerald-700'}`}>{signed(r.quantity, unit)}</span>
          </li>
        ))}
      </ul>
      {cursor && (
        <button type="button" disabled={loading} onClick={() => load({ before: cursor, append: true })}
                className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-300 text-sm">Load more</button>
      )}
    </div>
  );
}
