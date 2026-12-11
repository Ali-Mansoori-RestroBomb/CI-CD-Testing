import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import SheetShell from '../SheetShell.jsx';
import { supplierLedger, supplierLedgerCsv } from '../../../../../api/suppliersV2.js';
import { voidExpense } from '../../../../../api/expenses.js';
import { money } from './money.js';

const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const STATUS = { paid: 'Paid', partial: 'Part paid', unpaid: 'Unpaid' };

/** One supplier's ledger (spec §15, #13): running balance, bills with paid status, CSV, void a payment. */
export default function SupplierLedgerSheet({ rid, supplierId, supplierName, onClose, onPay }) {
  const [range, setRange] = useState({});
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0); // only the latest request may write state

  const load = useCallback(async () => {
    const id = ++seq.current;
    setError('');
    setLoading(true);
    try {
      const { data } = await supplierLedger(rid, supplierId, range);
      if (id !== seq.current) return;
      setView(data);
    } catch (err) {
      if (id !== seq.current) return;
      setView(null);
      setError(err?.response?.data?.error || 'Could not load the ledger');
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [rid, supplierId, range]);

  useEffect(() => { load(); }, [load]);

  const setDate = (key) => (e) => setRange((r) => {
    const next = { ...r };
    if (e.target.value) next[key] = e.target.value; else delete next[key];
    return next;
  });

  async function downloadCsv() {
    try {
      const { data } = await supplierLedgerCsv(rid, supplierId, range);
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ledger-${supplierName}.csv`;
      // In the document for the click (Firefox ignores a detached anchor);
      // revoke after the click has handed the URL to the download.
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setError('Could not download the ledger');
    }
  }

  async function confirmVoid() {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await voidExpense(rid, voiding, reason.trim());
      setVoiding(null);
      setReason('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not void the payment');
    } finally {
      setBusy(false);
    }
  }

  // Rendered in a row directly under the payment being voided, so it is on screen on a phone.
  const voidPanel = (
    <div className="rounded-lg border border-red-200 p-3">
      <label htmlFor="void-reason" className="block text-xs font-medium text-slate-600">Reason</label>
      <input id="void-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)}
             className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm" />
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => { setVoiding(null); setReason(''); }}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm">Back</button>
        <button type="button" onClick={confirmVoid} disabled={busy || !reason.trim()}
                className="min-h-[44px] flex-1 rounded-lg bg-red-700 text-sm font-medium text-white disabled:opacity-40">Confirm void</button>
      </div>
    </div>
  );

  return (
    <SheetShell title={`${supplierName} — ledger`} onClose={onClose} wide>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-slate-600">From
          <input type="date" aria-label="From" value={range.from || ''} onChange={setDate('from')}
                 className="mt-1 block min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <label className="text-xs font-medium text-slate-600">To
          <input type="date" aria-label="To" value={range.to || ''} onChange={setDate('to')}
                 className="mt-1 block min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <button type="button" onClick={downloadCsv}
                className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700">Download CSV</button>
        <button type="button" onClick={onPay}
                className="min-h-[44px] rounded-lg bg-slate-900 px-3 text-sm font-medium text-white">Record payment</button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-sm text-slate-500">Loading…</p>}

      {view && !loading && (
        <>
          <p className="mt-3 text-sm text-slate-700">
            <span className="font-medium">{view.balance >= 0 ? `Owe ${money(view.balance)}` : `Advance ${money(-view.balance)}`}</span>
            {view.overdue > 0 && <span className="ml-2 text-red-700">Overdue {money(view.overdue)}</span>}
          </p>
          {view.pending?.length > 0 && (
            <p className="mt-1 text-xs text-amber-700">
              {view.pending.length} payment{view.pending.length === 1 ? '' : 's'} awaiting approval — not counted yet
            </p>
          )}

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1 pr-2">Date</th><th className="py-1 pr-2">Details</th>
                  <th className="py-1 pr-2 text-right">Debit</th><th className="py-1 pr-2 text-right">Credit</th>
                  <th className="py-1 text-right">Balance</th><th />
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-slate-100">
                  <td /><td className="py-2 pr-2 text-slate-600">Opening balance</td><td /><td />
                  <td className="py-2 text-right tabular-nums">{money(view.openingBalance)}</td><td />
                </tr>
                {view.entries.map((e) => (
                  <Fragment key={e.id}>
                  <tr className={`border-t border-slate-100 ${e.voided ? 'text-slate-400 line-through' : ''}`}>
                    <td className="py-2 pr-2 whitespace-nowrap">{day(e.at)}</td>
                    <td className="py-2 pr-2">
                      {e.ref?.billId && e.kind === 'bill'
                        ? <Link to={`/inventory/bills?bill=${e.ref.billId}`} className="underline">{e.label}</Link>
                        : e.label}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{e.debit ? money(e.debit) : ''}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{e.credit ? money(e.credit) : ''}</td>
                    <td className="py-2 text-right tabular-nums">{money(e.balance)}</td>
                    <td className="py-2 pl-2 text-right">
                      {/* Spot-purchase and PO cash payments undo stock / PO state when voided — Expenses handles those. */}
                      {e.kind === 'payment' && e.ref?.expenseId && !e.voided && (e.voidable ? (
                        <button type="button" onClick={() => { setVoiding(e.ref.expenseId); setReason(''); }}
                                aria-label={`Void payment of ${money(e.credit)} on ${day(e.at)}`}
                                className="min-h-[44px] px-2 text-xs text-red-700 underline">Void payment</button>
                      ) : (
                        <span className="px-2 text-xs text-slate-500">Void from Expenses</span>
                      ))}
                    </td>
                  </tr>
                  {voiding && voiding === e.ref?.expenseId && (
                    <tr>
                      <td colSpan={6} className="pb-2">{voidPanel}</td>
                    </tr>
                  )}
                  </Fragment>
                ))}
                <tr className="border-t border-slate-200 font-medium">
                  <td /><td className="py-2 pr-2">Closing balance</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{money(view.totals.debit)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{money(view.totals.credit)}</td>
                  <td className="py-2 text-right tabular-nums">{money(view.closingBalance)}</td><td />
                </tr>
              </tbody>
            </table>
          </div>

          {view.bills?.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-medium text-slate-900">Bills</h3>
              <ul className="mt-2 space-y-1">
                {view.bills.map((b) => (
                  <li key={b.billId} className="flex justify-between text-sm">
                    <span>{b.invoiceNumber || '(no number)'} · {day(b.invoiceDate)}{b.dueAt ? ` · due ${day(b.dueAt)}` : ''}</span>
                    <span className="tabular-nums">{STATUS[b.status]}{b.outstanding > 0 ? ` · ${money(b.outstanding)} left` : ''}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

    </SheetShell>
  );
}
