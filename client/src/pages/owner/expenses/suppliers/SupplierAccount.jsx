import { useCallback, useEffect, useMemo, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';
import PaySheet from './PaySheet.jsx';
import { getSupplierStatement, previewSupplierPayment, createSupplierPayment, voidSupplierPayment, applySupplierAdvance } from '../../../../api/supplierCredit.js';
import { uploadReceipt as uploadExpenseReceipt } from '../../../../api/expenses.js';
import { downloadStatementPdf, downloadStatementXlsx } from '../purchases/purchaseExport.js';
import { balanceLabel } from './balance.js';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const STATUS = { unpaid: ['Unpaid', 'bg-red-50 text-red-700'], part_paid: ['Part paid', 'bg-amber-50 text-amber-700'], paid: ['Paid', 'bg-green-50 text-green-700'] };

/** One supplier's passbook: bills and payments by date with a running balance. */
export default function SupplierAccount({ restaurantId, supplier, canVoid, onBack }) {
  const [st, setSt] = useState(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);
  const load = useCallback(() => {
    getSupplierStatement(restaurantId, supplier.supplierId).then(setSt).catch((e) => setError(e?.response?.data?.error || 'Could not load the statement'));
  }, [restaurantId, supplier.supplierId]);
  useEffect(() => { load(); }, [load]);

  // Matches ExpenseLedger's onVoid pattern: a confirm dialog, not a reason prompt.
  const doVoid = async (id) => {
    if (!window.confirm('Void this payment? This cannot be undone.')) return;
    try { await voidSupplierPayment(restaurantId, id, 'voided from supplier account'); load(); }
    catch (e) { setError(e?.response?.data?.error || 'Could not void'); }
  };

  // Spend the advance on open bills, oldest payment first (same as the automatic
  // spend when a credit bill is approved). Stops at the first failure.
  const spendAdvance = async () => {
    setApplying(true); setError('');
    try {
      for (const p of st?.advancePayments || []) await applySupplierAdvance(restaurantId, p.id);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not use the advance');
    } finally {
      setApplying(false);
      load();
    }
  };
  // closing = what's owed net of advance, so closing + advance = the open dues.
  const canUseAdvance = !!st && st.advance > 0 && (st.advancePayments || []).length > 0 && st.closing + st.advance > 0.004;

  // Stable identities so PaySheet's preview effect (keyed on base/preview) doesn't
  // re-fire on every SupplierAccount render.
  const payBase = useMemo(() => ({ supplierId: supplier.supplierId }), [supplier.supplierId]);
  const previewPayment = useCallback((b) => previewSupplierPayment(restaurantId, b), [restaurantId]);
  const submitPayment = useCallback((b) => createSupplierPayment(restaurantId, b), [restaurantId]);
  const uploadPaymentReceipt = useCallback(
    (file) => uploadExpenseReceipt(restaurantId, file).then((r) => r.data?.url),
    [restaurantId],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 4l-6 6 6 6" /></svg>Suppliers
        </button>
        <div className="flex gap-2">
          {st && <Button variant="secondary" size="sm" onClick={() => downloadStatementXlsx(supplier.name, st)}>Excel</Button>}
          {st && <Button variant="secondary" size="sm" onClick={() => downloadStatementPdf(supplier.name, st)}>PDF</Button>}
          {canUseAdvance && <Button variant="secondary" size="sm" disabled={applying} onClick={spendAdvance}>{applying ? 'Applying...' : `Use advance ${inr(st.advance)}`}</Button>}
          <Button size="sm" onClick={() => setPaying(true)}>Pay</Button>
        </div>
      </div>
      <div className="rounded-xl bg-white p-4 shadow-sm">
        <p className="text-lg font-semibold text-gray-900">{supplier.name}</p>
        {/* From the statement just loaded (it reloads after every pay/void/advance), not
            the list row this account was opened from — that goes stale on the first payment. */}
        <p className="text-sm text-gray-600">
          {st
            ? (Math.round(st.closing) < 0 ? balanceLabel(st.closing) : `Owed ${balanceLabel(st.closing)}`)
            : `Owed ${inr(supplier.due)}${supplier.advance > 0 ? ` · advance ${inr(supplier.advance)}` : ''}`}
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {st && (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
              <th className="px-3 py-2">Date</th><th className="px-3 py-2">Entry</th><th className="px-3 py-2 text-right">Bill</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {st.rows.map((r) => (
                <tr key={`${r.kind}-${r.id}`}>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-500">{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                  <td className="px-3 py-2">
                    {r.kind === 'bill' ? (
                      <span className="inline-flex items-center gap-2">Credit bill
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[r.status]?.[1] || ''}`}>{STATUS[r.status]?.[0] || r.status}</span>
                        {r.pending && <span className="text-[11px] text-amber-700">awaiting approval</span>}
                      </span>
                    ) : (<span>Payment · {r.mode}{r.headOffice ? ' · head office' : ''}{r.note ? ` · ${r.note}` : ''}</span>)}
                  </td>
                  <td className="px-3 py-2 text-right">{r.kind === 'bill' ? inr(r.amount) : ''}</td>
                  <td className="px-3 py-2 text-right">{r.kind === 'payment' ? inr(r.amount) : ''}</td>
                  <td className="px-3 py-2 text-right font-medium">{balanceLabel(r.balance)}</td>
                  <td className="px-3 py-2 text-right">{r.kind === 'payment' && !r.headOffice && canVoid && (
                    <button type="button" onClick={() => doVoid(r.id)} className="text-xs text-gray-500 hover:text-red-600">Void</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaySheet open={paying} title={`Pay ${supplier.name}`} base={payBase} allowReserve
        preview={previewPayment} submit={submitPayment} uploadReceipt={uploadPaymentReceipt}
        onClose={() => setPaying(false)} onPaid={() => { setPaying(false); load(); }} />
    </div>
  );
}
