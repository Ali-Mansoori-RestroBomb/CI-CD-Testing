import { useEffect, useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { previewProduce, produceStock } from '../../../../api/stockV2.js';
import { fmt } from './format.js';

// Mirrors round3() in server/src/controllers/v2/stockActions.controller.js,
// which rounds perBatch * batches to 3 decimals before comparing against
// available stock. Comparing raw floats here could flag a batch as short (or
// miss one) on a repeating decimal the server would round the other way.
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * "Produce" — make N batches of a mix. StockRowSheet offers this action only
 * when `row.kind === 'made'`; that gate is a client-side approximation of what
 * the server actually requires (a production Recipe with at least one line —
 * see resolveProduction in server/src/controllers/v2/stockActions.controller.js),
 * so this sheet can still load into an ingredient with no recipe and must show
 * whatever error the server sends back rather than assume one exists.
 *
 * The preview (GET .../produce) is loaded on open rather than computed here,
 * because resolveProduction backs both the preview and the write — the same
 * function resolves the recipe, converts units and reads live stock either
 * way, so the numbers on screen cannot drift from what a submit would do.
 *
 * A successful save calls `onSaved`, not `onClose` — see CountItSheet's
 * docstring for why: the confirmation stays on screen and the operator
 * dismisses the sheet themselves once they've read it.
 */
export default function ProduceSheet({ row, restaurantId, onClose, onSaved, onBack }) {
  const [preview, setPreview] = useState(null);
  const [batches, setBatches] = useState('1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await previewProduce(restaurantId, row._id);
        if (!cancelled) setPreview(data);
      } catch (err) {
        if (!cancelled) setError(err?.response?.data?.error || 'Could not load the recipe');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restaurantId, row._id]);

  const n = Number(batches) || 0;
  const lines = (preview?.lines || []).map((l) => ({
    ...l,
    need: l.perBatch * n,
    isShort: l.available < round3(l.perBatch * n),
  }));
  const anyShort = lines.some((l) => l.isShort);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await produceStock(restaurantId, row._id, { batches: n });
      setResult(data);
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not produce');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Produce ${row.name}`} onClose={onClose}>
      {loading && <p className="text-sm text-slate-500">Loading…</p>}

      {!loading && preview && (
        <>
          <label className="block text-xs font-medium text-slate-600" htmlFor="batches">
            Batches
          </label>
          <input
            id="batches"
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={batches}
            onChange={(e) => setBatches(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
          />

          <p data-testid="produces" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
            Produces {fmt((preview.yield || 1) * n)} {preview.unit}
          </p>

          <ul className="mt-3 space-y-1">
            {lines.map((l) => (
              <li key={l.ingredientId} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate text-slate-700">{l.name}</span>
                <span className="flex items-center gap-2">
                  <span data-testid={`need-${l.ingredientId}`} className="text-slate-600">
                    {fmt(l.need)} {l.unit}
                  </span>
                  {l.isShort && (
                    <span
                      data-testid={`short-${l.ingredientId}`}
                      className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs text-red-700"
                    >
                      short
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="produce-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Produced {fmt(result.produced)} {result.unit}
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
          disabled={busy || loading || !preview || n <= 0 || anyShort}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Producing…' : 'Produce'}
        </button>
      </div>
    </SheetShell>
  );
}
