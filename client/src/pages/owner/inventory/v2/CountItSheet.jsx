import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { countStock } from '../../../../api/stockV2.js';
import { fmt } from './format.js';

/**
 * "Count it" — the row action that replaces the Take today's stock screen.
 *
 * The wording is fixed by spec §5.5: "should be", not "expected". It is what a
 * person says out loud at a shelf, and the difference in tone matters when the
 * next thing the screen does is ask why the number is wrong.
 *
 * The counted figure is posted as-is. The server turns it into a delta against
 * the row it reads at write time, so two people counting the same shelf seconds
 * apart cannot each apply their own idea of the difference.
 *
 * A successful save calls `onSaved`, not `onClose` — the confirmation below
 * ("Saved. 12 → 9.5 kg") is the whole point of "should be" over "expected"
 * (spec §5.5), so the sheet stays open and the operator dismisses it (Back,
 * Esc, or the backdrop) once they've read it. `onSaved` only tells the list
 * behind this sheet to refresh; it never closes anything.
 */
export default function CountItSheet({ row, restaurantId, onClose, onSaved, onBack }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await countStock(restaurantId, row._id, {
        counted: Number(counted),
        note: note.trim() || undefined,
      });
      setResult(data);
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the count');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Count ${row.name}`} onClose={onClose}>
      <p data-testid="should-be" className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
        {row.name}, should be {fmt(row.stock)} {row.unit}
      </p>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="counted">
        Counted
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="counted"
          type="number"
          inputMode="decimal"
          step="any"
          value={counted}
          onChange={(e) => setCounted(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <span className="text-sm text-slate-500">{row.unit}</span>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="count-note">
        Note (optional)
      </label>
      <input
        id="count-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="count-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Saved. {fmt(result.was)} → {fmt(result.now)} {result.unit} ({result.delta > 0 ? '+' : ''}{fmt(result.delta)})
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
          disabled={busy || counted === ''}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save count'}
        </button>
      </div>
    </SheetShell>
  );
}
