import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { wasteStock } from '../../../../api/stockV2.js';
import { fmt } from './format.js';

/**
 * The reasons the legacy Log waste screen offers, unchanged — spec §2
 * ("Naming — a hard constraint", docs/superpowers/specs/2026-08-06-inventory-
 * redesign-design.md) freezes user-facing vocabulary. Same six values, same
 * order, as `WASTE_REASONS` in client/src/pages/owner/inventory/LogWaste.jsx
 * and the `reason` enum in server/src/models/WasteLog.js.
 */
const REASONS = [
  ['spoilage', 'Spoilage'],
  ['cooking_error', 'Cooking Error'],
  ['over_portion', 'Over Portion'],
  ['breakage', 'Breakage'],
  ['expired', 'Expired'],
  ['other', 'Other'],
];

/**
 * "Log waste" — the row action that replaces the Log waste screen.
 *
 * The reason is required by the server (server/src/controllers/v2/
 * stockActions.controller.js wasteStock returns 400 "Pick a reason" when
 * absent) and gates the button here for the same cause: waste with no reason
 * is a number nobody can act on later.
 *
 * The screen does not stop an operator logging more than is on the shelf: the
 * server allows stock to go negative from waste deliberately, and a client
 * that refused would teach staff to under-report what they threw away.
 *
 * A successful save calls `onSaved`, not `onClose` — see CountItSheet's
 * docstring for why: the confirmation stays on screen and the operator
 * dismisses the sheet themselves once they've read it.
 */
export default function LogWasteSheet({ row, restaurantId, onClose, onSaved, onBack }) {
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await wasteStock(restaurantId, row._id, {
        quantity: Number(quantity),
        unit: row.unit,
        reason,
        note: note.trim() || undefined,
      });
      setResult(data);
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not log the waste');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Log waste — ${row.name}`} subtitle={`Now ${fmt(row.stock)} ${row.unit}`} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="waste-qty">
        How much was wasted
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="waste-qty"
          type="number"
          inputMode="decimal"
          step="any"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <span className="text-sm text-slate-500">{row.unit}</span>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="waste-reason">
        Reason
      </label>
      <select
        id="waste-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm"
      >
        <option value="">Pick a reason</option>
        {REASONS.map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="waste-note">
        Note (optional)
      </label>
      <input
        id="waste-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="waste-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Logged. {fmt(result.was)} → {fmt(result.now)} {result.unit}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700"
        >
          Back
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || quantity === '' || !reason}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Logging…' : 'Log waste'}
        </button>
      </div>
    </SheetShell>
  );
}
