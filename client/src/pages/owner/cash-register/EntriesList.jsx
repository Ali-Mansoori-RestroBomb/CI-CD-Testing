import Card from '../../../components/ui/Card.jsx';
import { voidExpense } from '../../../api/expenses.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const timeOf = (at) => { try { return new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

const KIND = {
  expense: { tag: 'Expense', dot: 'bg-amber-400' },
  withdrawal: { tag: 'Personal use', dot: 'bg-purple-400' },
  deposit: { tag: 'Deposit', dot: 'bg-green-500' },
};

export default function EntriesList({ entries = [], creditPOs = [], rid, canOperate, onChanged }) {
  const doVoid = async (id) => {
    if (!window.confirm('Void this entry? This reverses it everywhere (and any stock it added).')) return;
    try { await voidExpense(rid, id, 'Voided from Cash Register'); onChanged?.(); } catch { /* toast optional */ }
  };

  return (
    <Card title="Today's entries" padding="none">
      <ul className="divide-y divide-gray-100">
        {entries.map((e) => {
          const k = KIND[e.kind] || KIND.expense;
          const sign = e.kind === 'deposit' ? '+' : '−';
          const sub = [
            e.item ? `${e.item.quantity} ${e.item.unit}` : null,
            e.item ? null : (e.category || null),        // for stock the category shows via tag context; for expense show P&L category
            e.vendor ? `from ${e.vendor}` : null,
            e.note && e.note !== e.title ? e.note : null,
          ].filter(Boolean).join(' · ');
          return (
            <li key={e.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${k.dot}`} aria-hidden />
                  <span className="truncate font-semibold text-gray-900">{e.title || e.label}</span>
                  {e.item
                    ? <span className="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-blue-600">Stock</span>
                    : <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">{k.tag}</span>}
                </div>
                {sub && <p className="mt-0.5 pl-4 text-xs text-gray-500">{sub}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="text-right">
                  <div className={`tabular-nums font-semibold ${e.kind === 'deposit' ? 'text-green-600' : 'text-gray-900'}`}>{sign}{money(e.amount)}</div>
                  <div className="text-[11px] text-gray-400">{timeOf(e.at)}</div>
                </div>
                {canOperate && (
                  <button type="button" aria-label="Void entry" onClick={() => doVoid(e.id)}
                    className="rounded p-1 text-gray-300 hover:bg-gray-100 hover:text-red-500">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {creditPOs.map((p) => (
          <li key={p.poId} className="flex items-center justify-between bg-gray-50 px-4 py-2.5 text-sm">
            <span className="text-gray-400">Stock received, unpaid — {p.supplierName}</span>
            <span className="tabular-nums text-gray-400">{money(p.amount)}</span>
          </li>
        ))}
        {entries.length === 0 && creditPOs.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-gray-400">No cash entries yet today.</li>
        )}
      </ul>
    </Card>
  );
}
