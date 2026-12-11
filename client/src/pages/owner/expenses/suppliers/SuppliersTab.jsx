import { useCallback, useEffect, useState } from 'react';
import { getSupplierDues } from '../../../../api/supplierCredit.js';
import SupplierAccount from './SupplierAccount.jsx';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Outlet: who we owe, most first. Tap a supplier to open its account. */
export default function SuppliersTab({ restaurantId, canVoid }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    getSupplierDues(restaurantId).then((d) => setRows(d.suppliers || [])).catch((e) => setError(e?.response?.data?.error || 'Could not load suppliers'));
  }, [restaurantId]);
  useEffect(() => { load(); }, [load]);

  if (open) return <SupplierAccount restaurantId={restaurantId} supplier={open} canVoid={canVoid} onBack={() => { setOpen(null); load(); }} />;
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!rows) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!rows.length) return <p className="rounded-xl bg-white p-6 text-center text-sm text-gray-500 shadow-sm">Nothing owed to any supplier.</p>;

  const total = rows.reduce((s, r) => s + r.due, 0);
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">Owed to suppliers: <span className="font-semibold text-gray-900">{inr(total)}</span></p>
      <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl bg-white shadow-sm">
        {rows.map((r) => (
          <li key={`${r.supplierId}`}>
            <button type="button" disabled={!r.supplierId} onClick={() => setOpen(r)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-default">
              <div className="min-w-0">
                <p className="truncate font-medium text-gray-900">{r.name}</p>
                <p className="text-xs text-gray-500">
                  {r.billCount} unpaid bill{r.billCount === 1 ? '' : 's'}
                  {r.oldestUnpaidAt ? ` · oldest ${new Date(r.oldestUnpaidAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                  {r.pendingCount > 0 ? ` · ${r.pendingCount} awaiting approval` : ''}
                  {r.advance > 0 ? ` · advance ${inr(r.advance)}` : ''}
                </p>
              </div>
              <span className="shrink-0 font-semibold text-gray-900">{inr(r.due)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
