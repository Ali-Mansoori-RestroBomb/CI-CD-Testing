import { useEffect, useState } from 'react';
import { previewDeduction } from '../../../../api/recipesV2.js';

const ORDER_TYPES = [['dine_in', 'Dine-in'], ['delivery', 'Delivery'], ['counter', 'Counter']];
const chip = (on) => `min-h-[44px] rounded-full border px-3 text-sm ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-700'}`;

/** Runs the real deduction engine on one made-up order. Read-only. */
export default function DeductionPreview({ restaurantId, menuItemId, sizes = [], dirty }) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(sizes[0]?.key ?? null);
  const [orderType, setOrderType] = useState('dine_in');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // The editor's `sizes` can arrive after mount (RecipeEditorSheet seeds them
  // from the server response once `getRecipe` resolves) — if the picked size
  // is no longer one of the offered keys (including the initial `null`
  // before any size existed), fall back to the first real size instead of
  // sending a stale/invalid variantKey.
  useEffect(() => {
    if (!sizes.some((s) => s.key === size)) {
      setSize(sizes[0]?.key ?? null);
      // The picked size changed under it — a result computed for the old
      // (now-gone) size would be shown next to a chip it no longer matches.
      setResult(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes]);

  // A result on screen describes one specific size + order-type combination.
  // Changing either selection makes that result stale, so both pickers clear
  // it themselves rather than relying on `show()` to catch up later.
  function pickSize(key) {
    setSize(key);
    setResult(null);
  }

  function pickOrderType(v) {
    setOrderType(v);
    setResult(null);
  }

  async function show() {
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await previewDeduction(restaurantId, { menuItemId, variantKey: size, orderType, quantity: 1 });
      setResult(r.data.lines || []);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not work this out');
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
              className="min-h-[44px] w-full text-left text-sm font-medium text-slate-800">
        Try an order {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="mt-2 space-y-3">
          {dirty && <p className="text-sm text-amber-700">Save first — this shows what is saved.</p>}
          {sizes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {sizes.map((s) => (
                <button key={s.key} type="button" className={chip(size === s.key)} onClick={() => pickSize(s.key)}>{s.label}</button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {ORDER_TYPES.map(([v, l]) => (
              <button key={v} type="button" className={chip(orderType === v)} onClick={() => pickOrderType(v)}>{l}</button>
            ))}
          </div>
          <button type="button" onClick={show} disabled={busy}
                  className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40">
            {busy ? 'Working…' : 'Show'}
          </button>
          {error && <p className="text-sm text-red-700">{error}</p>}
          {result && result.length === 0 && <p className="text-sm text-slate-600">This order takes nothing from stock.</p>}
          {result && result.length > 0 && (
            <ul className="space-y-1 text-sm text-slate-800">
              {result.map((l) => <li key={l.ingredientId}>{`${l.qty} ${l.unit} ${l.name}`}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
