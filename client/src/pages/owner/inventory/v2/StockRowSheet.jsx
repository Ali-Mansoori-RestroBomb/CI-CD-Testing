import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import CountItSheet from './CountItSheet.jsx';
import AddStockSheet from './AddStockSheet.jsx';
import LogWasteSheet from './LogWasteSheet.jsx';
import ProduceSheet from './ProduceSheet.jsx';
import IngredientDetailsSheet from './IngredientDetailsSheet.jsx';
import { fmt } from './format.js';
import { acceptSuggestedPar } from '../../../../api/stockV2.js';
import { hasParSuggestion } from './parSuggestion.js';

/**
 * One ingredient's menu — the collapsing move of spec §5.1. Take stock, Restock
 * and Log waste stop being screens you navigate to and hunt inside, because by
 * the time this opens the operator has already said which ingredient they meant.
 *
 * Produce is offered only for a mix: `row.kind === 'made'` is the client's proxy
 * for "has a production recipe", which is what the server actually gates on.
 * resolveProduction() in server/src/controllers/v2/stockActions.controller.js
 * does not read ingredient.kind at all — it looks up a Recipe with
 * `scope: 'production'` matching the ingredient, and returns a 400 ("This is
 * not made in-house — it has no production recipe") when none exists with at
 * least one line. The two conditions usually coincide, but a `made` ingredient
 * whose recipe was deleted would still show Produce here and hit that 400 —
 * this menu is a client-side approximation, not the same check.
 */
export default function StockRowSheet({ row, restaurantId, parEnabled = false, onClose, onChanged, onSaved }) {
  const [action, setAction] = useState(null);
  const [parBusy, setParBusy] = useState(false);
  const [parError, setParError] = useState('');
  const [parSaved, setParSaved] = useState(null);

  const shared = { row, restaurantId, onClose, onChanged, onSaved, onBack: () => setAction(null) };

  // Stays open on success, like Count it: onSaved refreshes the list and this
  // row's own figures, and the operator dismisses the sheet themselves.
  const useSuggestedPar = async () => {
    setParBusy(true);
    setParError('');
    try {
      const { data } = await acceptSuggestedPar(restaurantId, row._id);
      setParSaved(data.par);
      onSaved?.();
    } catch (err) {
      setParError(err?.response?.data?.error || 'Could not set par');
    } finally {
      setParBusy(false);
    }
  };

  if (action === 'count') return <CountItSheet {...shared} />;
  if (action === 'add') return <AddStockSheet {...shared} />;
  if (action === 'waste') return <LogWasteSheet {...shared} />;
  if (action === 'produce') return <ProduceSheet {...shared} />;
  if (action === 'edit') return <IngredientDetailsSheet {...shared} />;

  const actions = [
    ['count', 'Count it'],
    ['add', 'Add stock'],
    ['waste', 'Log waste'],
    ...(row.kind === 'made' ? [['produce', 'Produce']] : []),
    ['edit', 'Edit details'],
  ];

  return (
    <SheetShell
      title={row.name}
      subtitle={`${fmt(row.stock)} ${row.unit}${row.par > 0 ? ` · par ${fmt(row.par)}` : ''}`}
      onClose={onClose}
    >
      {parEnabled && hasParSuggestion(row) && (
        <div data-testid="suggested-par-block"
             className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
          <div className="text-sm text-indigo-900">
            Suggested par: <strong>{fmt(row.suggestedPar)} {row.unit}</strong>
          </div>
          {row.suggestedParBasis && (
            <div className="mt-0.5 text-xs text-indigo-700">{row.suggestedParBasis}</div>
          )}
          <button
            type="button"
            onClick={useSuggestedPar}
            disabled={parBusy}
            className="mt-2 min-h-[44px] rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white disabled:opacity-60"
          >
            Use suggested par
          </button>
        </div>
      )}
      {parSaved != null && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Par set to {fmt(parSaved)} {row.unit}.
        </p>
      )}
      {parError && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{parError}</p>
      )}
      <div className="space-y-2">
        {actions.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setAction(key)}
            className="min-h-[48px] w-full rounded-lg border border-slate-200 bg-white px-3 text-left text-sm font-medium text-slate-800 active:bg-slate-50"
          >
            {label}
          </button>
        ))}
      </div>
    </SheetShell>
  );
}
