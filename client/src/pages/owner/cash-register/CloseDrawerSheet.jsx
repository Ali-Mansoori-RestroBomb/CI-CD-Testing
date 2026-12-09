import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import { closeShift } from '../../../api/cashRegister.js';
import { sumDenominations, varianceState } from './cashMath.js';

const NOTES = [500, 200, 100, 50, 20, 10, 5, 2, 1];
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const TONE = { positive: 'text-green-600', warning: 'text-amber-600', negative: 'text-red-600' };

export default function CloseDrawerSheet({ rid, current, onClose, onClosed, onStale, bankOut = false }) {
  const [counts, setCounts] = useState({});
  const [notes, setNotes] = useState('');
  const [keepFloat, setKeepFloat] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rows = NOTES.map((note) => ({ note, count: Number(counts[note]) || 0 }));
  const counted = sumDenominations(rows);
  const expected = current?.cash?.expected || 0;
  const variance = Math.round((counted - expected) * 100) / 100;
  const vs = varianceState(variance);
  // Flash POS tokens still unpaid in this window — warn before the drawer is counted.
  const openTabs = current?.openTokenTabs || { count: 0, total: 0 };
  // Extended (9 Teas-style) close: keep a float for tomorrow, bank the rest of the counted cash.
  const retained = keepFloat === '' ? null : Math.max(0, Number(keepFloat) || 0);
  const toBank = bankOut && retained != null ? Math.round((counted - retained) * 100) / 100 : null;

  const submit = async () => {
    setSaving(true); setError('');
    try {
      await closeShift(rid, {
        actualCash: counted,
        denominations: rows.filter((r) => r.count > 0),
        notes: notes.trim() || undefined,
        ...(bankOut && retained != null ? { retainedFloat: retained } : {}),
      });
      onClosed?.();
    } catch (e) {
      const msg = e.response?.data?.error || 'Could not close the drawer';
      setError(msg);
      // 409: already closed — by the automatic day-close or on another device — the page's "open" view is stale.
      if (e.response?.status === 409) onStale?.(msg);
    }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div className="relative z-10 w-full max-w-lg rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <h3 className="mb-3 text-base font-bold">Count the drawer</h3>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        {openTabs.count > 0 && (
          <div
            data-testid="open-token-tabs"
            className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"
              strokeLinecap="round" className="mt-0.5 shrink-0" aria-hidden="true">
              <path d="M10 6.5v4" /><path d="M10 13.5h.01" />
              <path d="M10 2.5 2.5 16.5h15L10 2.5Z" strokeLinejoin="round" />
            </svg>
            <span>
              <b className="tabular-nums">{openTabs.count}</b> open {openTabs.count === 1 ? 'token' : 'tokens'}
              {' · '}<b className="tabular-nums">{money(openTabs.total)}</b> unpaid.
              <span className="block text-xs text-amber-800">Settle them first, or they roll into tomorrow.</span>
            </span>
          </div>
        )}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {NOTES.map((note) => (
            <div key={note} className="flex items-center gap-3">
              <span className="w-16 text-sm text-gray-600">₹{note}</span>
              <span className="text-gray-400">×</span>
              <input type="number" min={0} inputMode="numeric" aria-label={`₹${note} count`}
                value={counts[note] ?? ''} onChange={(e) => setCounts((p) => ({ ...p, [note]: e.target.value }))}
                className="w-20 rounded-lg border border-gray-200 px-2 py-2 text-sm" />
              <span className="ml-auto tabular-nums text-sm text-gray-500">{money((Number(counts[note]) || 0) * note)}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-sm">
          <div className="flex justify-between"><span>Expected</span><span className="tabular-nums">{money(expected)}</span></div>
          <div className="flex justify-between font-bold"><span>Counted</span><span data-testid="counted-total" className="tabular-nums">{money(counted)}</span></div>
          <div className="flex justify-between font-bold">
            <span>Short cash</span>
            <span data-testid="variance" className={`tabular-nums ${TONE[vs.tone]}`}>{vs.label}</span>
          </div>
        </div>
        {bankOut && (
          <div className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="keep-float" className="text-gray-600">Float to keep for tomorrow</label>
              <div className="flex items-center gap-1">
                <span className="text-gray-400">₹</span>
                <input id="keep-float" type="number" min={0} inputMode="numeric" aria-label="Float to keep for tomorrow"
                  value={keepFloat} onChange={(e) => setKeepFloat(e.target.value)}
                  className="w-24 rounded-lg border border-gray-200 px-2 py-2 text-right text-sm" />
              </div>
            </div>
            <div className="flex justify-between font-bold">
              <span>Cash to bank</span>
              <span data-testid="cash-to-bank" className="tabular-nums">{toBank != null ? money(toBank) : '—'}</span>
            </div>
          </div>
        )}
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)"
          className="mt-3 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving}>Close day</Button>
        </div>
      </div>
    </div>
  );
}
