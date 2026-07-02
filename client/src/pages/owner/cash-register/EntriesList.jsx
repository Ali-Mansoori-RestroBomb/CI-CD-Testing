import Card from '../../../components/ui/Card.jsx';
import { voidExpense } from '../../../api/expenses.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function EntriesList({ entries = [], creditPOs = [], rid, canOperate, onChanged }) {
  const doVoid = async (id) => {
    if (!window.confirm('Void this entry? This reverses it everywhere (and any stock it added).')) return;
    try { await voidExpense(rid, id, 'Voided from Cash Register'); onChanged?.(); } catch { /* no-op; toast optional */ }
  };
  return (
    <Card title="Today's entries" padding="none">
      <ul className="divide-y divide-gray-100">
        {entries.map((e) => (
          <li key={e.id} className="flex items-center justify-between px-4 py-2 text-sm">
            <span className="text-gray-700">{e.label}{e.kind === 'withdrawal' ? ' · personal' : ''}</span>
            <span className="flex items-center gap-3">
              <span className="tabular-nums font-medium">{money(e.amount)}</span>
              {canOperate && (
                <button type="button" aria-label="Void entry" onClick={() => doVoid(e.id)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>
                </button>
              )}
            </span>
          </li>
        ))}
        {creditPOs.map((p) => (
          <li key={p.poId} className="flex items-center justify-between bg-gray-50 px-4 py-2 text-sm text-gray-400">
            <span>Stock received, unpaid — {p.supplierName}</span>
            <span className="tabular-nums">{money(p.amount)}</span>
          </li>
        ))}
        {entries.length === 0 && creditPOs.length === 0 && (
          <li className="px-4 py-6 text-center text-sm text-gray-400">No cash entries yet today.</li>
        )}
      </ul>
    </Card>
  );
}
