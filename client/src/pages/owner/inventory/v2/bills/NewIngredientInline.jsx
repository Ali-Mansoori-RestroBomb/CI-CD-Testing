import { useState } from 'react';
import { createIngredient } from '../../../../../api/stockV2.js';

const UNITS = ['kg', 'g', 'litre', 'ml', 'piece'];
// Strip pack text so "Mozzarella 1kg" proposes "Mozzarella".
const proposeName = (s) => String(s || '').replace(/\d+(\.\d+)?\s*(kg|g|gm|l|ltr|ml|pcs?|x)\b.*$/i, '').trim();

/** Create a bought ingredient from a bill line (spec §7 step 6). */
export default function NewIngredientInline({ rid, line, onCreated, onCancel }) {
  const [name, setName] = useState(proposeName(line.description));
  const [unit, setUnit] = useState('kg');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    setError('');
    try {
      // The bill printed the HSN with its rate - keep both instead of a name-based guess.
      // A rate with no HSN is just the line's default, so it is not sent.
      const printed = line.hsnCode && line.gstRatePercent !== null && line.gstRatePercent !== undefined;
      const { data } = await createIngredient(rid, {
        name: name.trim(), unit,
        ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
        ...(printed ? { gstRatePercent: line.gstRatePercent } : {}),
      });
      const ing = data?.ingredient || data;
      onCreated({ ingredientId: ing._id, ingredientName: ing.name, ingredientUnit: ing.unit });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create this item');
    } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 rounded border border-slate-200 p-2">
      <div className="grid grid-cols-3 gap-2">
        <input aria-label="New item name" value={name} onChange={(e) => setName(e.target.value)} className="col-span-2 rounded border px-2 py-1 text-sm" />
        <select aria-label="New item unit" value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded border px-1 py-1 text-sm">
          {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-[44px] flex-1 rounded border text-sm">Cancel</button>
        <button type="button" disabled={busy || !name.trim()} onClick={create} className="min-h-[44px] flex-1 rounded bg-slate-900 text-sm text-white">Create and use</button>
      </div>
    </div>
  );
}
