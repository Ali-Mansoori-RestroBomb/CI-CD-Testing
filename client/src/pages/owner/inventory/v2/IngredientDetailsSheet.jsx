import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { createIngredient, updateIngredient, deleteIngredient } from '../../../../api/stockV2.js';

const LOCATIONS = ['unassigned', 'walk-in', 'dry-store', 'bar', 'counter', 'prep-line'];
const CADENCES = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['never', 'Never'],
];

/**
 * "Edit details", and the same form in create mode.
 *
 * One component for both because a create form and an edit form that drift apart
 * is exactly how the legacy screens ended up writing stockLink in two
 * incompatible shapes.
 *
 * There is no stock field in edit mode. The server refuses one (updateIngredient
 * in server/src/controllers/v2/ingredient.controller.js never reads `stock` off
 * the body), and a field the server ignores is worse than no field at all —
 * Count it is how a figure is corrected. An opening balance appears only when
 * creating, which is the single moment a number can arrive with no prior ledger
 * row to reconcile against.
 */
export default function IngredientDetailsSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const editing = !!row?._id;

  const [form, setForm] = useState({
    name: row?.name || '',
    unit: row?.unit || 'kg',
    kind: row?.kind || 'bought',
    par: row?.par ?? '',
    cost: row?.cost ?? '',
    yieldPercent: row?.yieldPercent ?? 100,
    location: row?.location || 'unassigned',
    countCadence: row?.countCadence || 'weekly',
    isPackaging: !!row?.isPackaging,
    stock: '',
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = {
        name: form.name.trim(),
        unit: form.unit.trim(),
        // `kind` deliberately not sent (Finding 6, whole-branch review): the
        // server's updateIngredient whitelist doesn't read it, and neither
        // mode here renders a control to change it — creating a mix is
        // Slice 5's job. Sending a field the server ignores is worse than no
        // field at all (see this file's own docstring on `stock`, above).
        par: Number(form.par) || 0,
        cost: Number(form.cost) || 0,
        yieldPercent: Number(form.yieldPercent),
        location: form.location,
        countCadence: form.countCadence,
        isPackaging: form.isPackaging,
      };
      if (editing) {
        await updateIngredient(restaurantId, row._id, body);
      } else {
        if (form.stock !== '') body.stock = Number(form.stock);
        await createIngredient(restaurantId, body);
      }
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await deleteIngredient(restaurantId, row._id);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not delete');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={editing ? `Edit ${row.name}` : 'Add ingredient'} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="ing-name">Name</label>
      <input id="ing-name" value={form.name} onChange={set('name')}
             className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-unit">Unit</label>
          <input id="ing-unit" value={form.unit} onChange={set('unit')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-par">Par</label>
          <input id="ing-par" type="number" inputMode="decimal" step="any" value={form.par} onChange={set('par')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-cost">Cost per unit</label>
          <input id="ing-cost" type="number" inputMode="decimal" step="any" value={form.cost} onChange={set('cost')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-yield">Yield %</label>
          <input id="ing-yield" type="number" inputMode="numeric" min="1" max="100"
                 value={form.yieldPercent} onChange={set('yieldPercent')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-location">Location</label>
          <select id="ing-location" value={form.location} onChange={set('location')}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            {LOCATIONS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-cadence">Count cadence</label>
          <select id="ing-cadence" value={form.countCadence} onChange={set('countCadence')}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            {CADENCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>

      {!editing && (
        <>
          <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="ing-opening">
            Opening balance (optional)
          </label>
          <input id="ing-opening" type="number" inputMode="decimal" step="any"
                 value={form.stock} onChange={set('stock')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </>
      )}

      <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.isPackaging} onChange={set('isPackaging')} className="h-4 w-4" />
        Packaging — excluded from food cost
      </label>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onBack || onClose}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700">
          Back
        </button>
        <button type="button" onClick={save} disabled={busy || !form.name.trim() || !form.unit.trim()}
                className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>

      {editing && !confirmDelete && (
        <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy}
                className="mt-3 min-h-[44px] w-full rounded-lg border border-red-200 text-sm font-medium text-red-700 disabled:opacity-40">
          Delete
        </button>
      )}

      {editing && confirmDelete && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">
            Delete {row.name}? If it is still referenced anywhere — used in a recipe, produced by a recipe, or
            has stock history — it is kept and hidden instead.
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setConfirmDelete(false)}
                    className="min-h-[44px] flex-1 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700">
              Cancel
            </button>
            <button type="button" onClick={remove} disabled={busy}
                    className="min-h-[44px] flex-1 rounded-lg bg-red-600 text-sm font-medium text-white disabled:opacity-40">
              Yes, delete
            </button>
          </div>
        </div>
      )}
    </SheetShell>
  );
}
