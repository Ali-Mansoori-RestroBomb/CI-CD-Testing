import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import CountItSheet from './CountItSheet.jsx';
import AddStockSheet from './AddStockSheet.jsx';
import LogWasteSheet from './LogWasteSheet.jsx';
import ProduceSheet from './ProduceSheet.jsx';
import IngredientDetailsSheet from './IngredientDetailsSheet.jsx';

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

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
export default function StockRowSheet({ row, restaurantId, onClose, onChanged }) {
  const [action, setAction] = useState(null);

  const shared = { row, restaurantId, onClose, onChanged, onBack: () => setAction(null) };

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
