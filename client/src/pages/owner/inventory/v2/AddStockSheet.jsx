import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { addStock } from '../../../../api/stockV2.js';
import { entryUnitOptions } from '../../../../utils/unitConvert.js';
import { fmt } from './format.js';

/**
 * "Add stock" — the row action that replaces the Restock screen.
 *
 * The unit selector exists because an operator holding a 500 g pack should type
 * 500 and pick g, not divide by a thousand in their head at a delivery door. The
 * server converts; the client never does.
 *
 * Cost is optional and only sent when typed. Sending the unchanged current cost
 * on every delivery would fill the cost history with rows that record nothing.
 *
 * A successful save calls `onSaved`, not `onClose` — see CountItSheet's
 * docstring for why: the confirmation stays on screen and the operator
 * dismisses the sheet themselves once they've read it.
 */
export default function AddStockSheet({ row, restaurantId, onClose, onSaved, onBack }) {
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState(row.unit);
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const units = entryUnitOptions(row.unit);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = { quantity: Number(quantity), unit, note: note.trim() || undefined };
      if (cost !== '') body.cost = Number(cost);
      const { data } = await addStock(restaurantId, row._id, body);
      setResult(data);
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not add stock');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Add stock — ${row.name}`} subtitle={`Now ${fmt(row.stock)} ${row.unit}`} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="add-qty">
        How much arrived
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="add-qty"
          type="number"
          inputMode="decimal"
          step="any"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <select
          aria-label="Unit"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          className="min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
        >
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="add-cost">
        Cost per {row.unit} (optional)
      </label>
      <input
        id="add-cost"
        type="number"
        inputMode="decimal"
        step="any"
        value={cost}
        onChange={(e) => setCost(e.target.value)}
        placeholder={String(row.cost || '')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
      />

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="add-note">
        Note (optional)
      </label>
      <input
        id="add-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="add-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Added. {fmt(result.was)} → {fmt(result.now)} {result.unit}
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
          disabled={busy || quantity === ''}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Adding…' : 'Add stock'}
        </button>
      </div>
    </SheetShell>
  );
}
