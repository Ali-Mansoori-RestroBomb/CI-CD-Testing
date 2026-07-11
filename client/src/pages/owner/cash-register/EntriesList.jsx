import { useState } from 'react';
import Card from '../../../components/ui/Card.jsx';
import { voidExpense } from '../../../api/expenses.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const timeOf = (at) => { try { return new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

const KIND = {
  sale: { tag: 'Sale', dot: 'bg-emerald-500' },
  expense: { tag: 'Expense', dot: 'bg-amber-500' },
  withdrawal: { tag: 'Personal', dot: 'bg-purple-500' },
  deposit: { tag: 'Deposit', dot: 'bg-emerald-500' },
};
const FILTERS = [{ k: 'all', label: 'All' }, { k: 'cash', label: 'Cash' }, { k: 'online', label: 'Online' }];

export default function EntriesList({ entries = [], creditPOs = [], rid, canOperate, onChanged }) {
  const [filter, setFilter] = useState('all');
  const doVoid = async (id) => {
    if (!window.confirm('Void this entry? This reverses it everywhere (and any stock it added).')) return;
    try { await voidExpense(rid, id, 'Voided from Cash Register'); onChanged?.(); } catch { /* toast optional */ }
  };

  const shown = entries.filter((e) => filter === 'all' || e.channel === filter);

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <h3 className="text-sm font-bold text-gray-900">Today&apos;s entries</h3>
        <div className="flex rounded-lg bg-gray-100 p-0.5">
          {FILTERS.map((f) => (
            <button key={f.k} type="button" onClick={() => setFilter(f.k)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition ${filter === f.k ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <ul className="divide-y divide-gray-50">
        {shown.map((e) => {
          const k = KIND[e.kind] || KIND.expense;
          const isStock = !!e.item;
          const isIncome = e.kind === 'sale' || e.kind === 'deposit';
          const sub = e.kind === 'sale'
            ? `${(e.method || e.channel || '').toUpperCase()}${e.channel === 'online' ? '' : ''}`
            : [
                e.item ? `${e.item.quantity} ${e.item.unit}` : (e.category || null),
                e.vendor ? `from ${e.vendor}` : null,
                // Non-cash money-out (UPI/card/bank) — show the mode so it's clear this
                // didn't come out of the cash drawer.
                e.mode && e.mode !== 'cash' ? String(e.mode).toUpperCase() : null,
              ].filter(Boolean).join(' · ');
          return (
            <li key={e.id} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-gray-50/70">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${k.dot}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold text-gray-900">{e.title || e.label}</span>
                  <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${isStock ? 'bg-blue-50 text-blue-700' : e.channel === 'online' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-500'}`}>
                    {isStock ? 'Stock' : e.kind === 'sale' ? (e.channel === 'online' ? 'Online' : 'Cash') : k.tag}
                  </span>
                </div>
                {sub && <p className="mt-0.5 truncate text-xs text-gray-500">{sub}</p>}
              </div>
              <div className="shrink-0 text-right">
                <div className={`tabular-nums text-sm font-bold ${isIncome ? 'text-emerald-600' : 'text-gray-900'}`}>
                  {isIncome ? '+' : '−'}{money(e.amount)}
                </div>
                <div className="text-[11px] text-gray-400">{timeOf(e.at)}</div>
              </div>
              {canOperate && e.kind !== 'sale' && (
                <button type="button" aria-label="Void entry" onClick={() => doVoid(e.id)}
                  className="-mr-1 shrink-0 rounded-lg p-2 text-gray-300 opacity-0 transition hover:bg-red-50 hover:text-red-500 focus:opacity-100 group-hover:opacity-100">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
                </button>
              )}
            </li>
          );
        })}

        {filter !== 'online' && creditPOs.map((p) => (
          <li key={p.poId} className="flex items-center gap-3 px-4 py-3">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-gray-300" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm text-gray-400">Stock received, unpaid — {p.supplierName}</span>
            <span className="shrink-0 tabular-nums text-sm text-gray-400">{money(p.amount)}</span>
          </li>
        ))}

        {shown.length === 0 && (
          <li className="px-4 py-10 text-center text-sm text-gray-400">No {filter === 'all' ? '' : filter + ' '}entries yet today.</li>
        )}
      </ul>
    </Card>
  );
}
