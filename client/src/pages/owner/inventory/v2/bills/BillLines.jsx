import AddItemPicker from '../purchasing/AddItemPicker.jsx';
import { prefillLine } from '../../../../../api/suppliersV2.js';
import { computeLine } from './billMath.js';

const GST_OPTIONS = [0, 0.25, 3, 5, 12, 18, 28, 40];
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let keySeq = 0;
export const newKey = () => `k${(keySeq += 1)}`;

/** The editable line table for a bill. `taxMode` drives the per-line total shown. */
export default function BillLines({ rid, supplierId, lines, taxMode, onChange, readOnly = false, renderMatch }) {
  // Always updater functions: an add that awaits prefill must not overwrite edits made meanwhile.
  const update = (key, patch) => onChange((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key) => onChange((ls) => ls.filter((l) => l.key !== key));

  async function add(pick) {
    let p = {};
    try { p = (await prefillLine(rid, { supplierId, ingredientId: pick.ingredientId })).data || {}; } catch { /* prefill is a convenience */ }
    const packSize = p.packSize ?? pick.packSize ?? 1;
    onChange((ls) => [...ls, {
      key: newKey(), ingredientId: pick.ingredientId, ingredientName: pick.name, ingredientUnit: pick.unit,
      description: pick.name, billedQty: 1, billedUnit: p.purchaseUnit || pick.purchaseUnit || pick.unit, packSize,
      unitPrice: p.lastPrice ?? (pick.unitCost ? Math.round(pick.unitCost * packSize * 100) / 100 : ''),
      gstRatePercent: p.gstRatePercent ?? null, mrp: p.mrp ?? '', hsnCode: p.hsnCode ?? null, discount: '',
      match: { status: 'matched', by: 'user' },
    }]);
  }

  return (
    <div className="mt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Items</p>
      {lines.length === 0 && <p className="mt-1 text-sm text-slate-500">No items yet.</p>}
      <ul className="mt-1 space-y-3">
        {lines.map((l) => {
          const name = l.ingredientName || l.description || 'Item';
          const c = computeLine(l, taxMode);
          const ignored = l.match?.status === 'ignored';
          return (
            <li key={l.key} className={`rounded-lg border p-2 ${ignored ? 'border-slate-100 opacity-60' : 'border-slate-200'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{name}</p>
                  {l.description && l.description !== name && <p className="truncate text-xs text-slate-500">{l.description}</p>}
                </div>
                <span className="shrink-0 text-sm tabular-nums">{money(c.lineTotal)}</span>
              </div>
              {renderMatch?.(l, (patch) => update(l.key, patch))}
              {!ignored && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <label className="text-xs">Qty
                    <input aria-label={`Quantity for ${name}`} inputMode="decimal" disabled={readOnly} value={l.billedQty}
                           onChange={(e) => update(l.key, { billedQty: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">Price / {l.billedUnit || 'unit'}
                    <input aria-label={`Price for ${name}`} inputMode="decimal" disabled={readOnly} value={l.unitPrice}
                           onChange={(e) => update(l.key, { unitPrice: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">GST %
                    <select aria-label={`GST for ${name}`} disabled={readOnly} value={l.gstRatePercent ?? ''}
                            onChange={(e) => update(l.key, { gstRatePercent: e.target.value === '' ? null : Number(e.target.value) })}
                            className="mt-1 w-full rounded border px-1 py-1 text-sm">
                      <option value="">—</option>
                      {GST_OPTIONS.map((g) => <option key={g} value={g}>{g}%</option>)}
                    </select>
                  </label>
                  <label className="text-xs">{l.ingredientUnit || 'Stock'} per {l.billedUnit || 'unit'}
                    <input aria-label={`Pack size for ${name}`} inputMode="decimal" disabled={readOnly} value={l.packSize ?? ''}
                           onChange={(e) => update(l.key, { packSize: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">MRP
                    <input aria-label={`MRP for ${name}`} inputMode="decimal" disabled={readOnly} value={l.mrp ?? ''}
                           onChange={(e) => update(l.key, { mrp: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                  <label className="text-xs">Discount ₹
                    <input aria-label={`Discount for ${name}`} inputMode="decimal" disabled={readOnly} value={l.discount ?? ''}
                           onChange={(e) => update(l.key, { discount: e.target.value })} className="mt-1 w-full rounded border px-2 py-1 text-sm" />
                  </label>
                </div>
              )}
              {!readOnly && (
                <button type="button" onClick={() => remove(l.key)} className="mt-1 min-h-[44px] text-xs text-red-600">Remove {name}</button>
              )}
            </li>
          );
        })}
      </ul>
      {!readOnly && (
        <div className="mt-2">
          <AddItemPicker rid={rid} supplierId={supplierId} excludeIds={[]} onPick={add} />
        </div>
      )}
    </div>
  );
}
