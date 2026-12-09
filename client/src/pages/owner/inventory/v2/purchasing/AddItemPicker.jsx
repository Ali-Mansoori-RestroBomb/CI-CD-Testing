import { useEffect, useMemo, useState } from 'react';
import { listStock } from '../../../../../api/stockV2.js';
import { listSupplierItems } from '../../../../../api/suppliersV2.js';

/**
 * "Add item" for a purchase order (spec 2026-10-05 §8, item #3). The search box
 * is always shown — a supplier list is short but a restaurant's ingredient list
 * is not. This supplier's items come first, with their last price; then every
 * other bought ingredient. Mixes (made in-house) and items already on the order
 * are not offered: the server refuses both.
 */
export default function AddItemPicker({ rid, supplierId, excludeIds = [], onPick }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [stock, setStock] = useState([]);
  const [supplierItems, setSupplierItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    listStock(rid)
      .then(({ data }) => { if (alive) setStock(data?.rows || []); })
      .catch(() => { if (alive) setError('Could not load items'); });
    if (supplierId) {
      listSupplierItems(rid, supplierId)
        .then(({ data }) => { if (alive) setSupplierItems(data?.items || []); })
        .catch(() => { if (alive) setSupplierItems([]); });
    } else {
      setSupplierItems([]);
    }
    return () => { alive = false; };
  }, [rid, supplierId]);

  const options = useMemo(() => {
    const excluded = new Set(excludeIds.map(String));
    const byId = new Map(stock.filter((r) => r.kind !== 'made').map((r) => [String(r._id), r]));
    const out = [];
    const seen = new Set();
    for (const si of supplierItems) {
      const id = String(si.ingredientId);
      const row = byId.get(id);
      if (!row || excluded.has(id) || seen.has(id)) continue;
      seen.add(id);
      // Pack from the ingredient itself — what the server's buildLines snapshots
      // on save — so the line's pack count does not change once saved. Only the
      // price comes from this supplier's memory.
      out.push({
        ingredientId: id, name: row.name, unit: row.unit,
        packSize: row.packSize || null, purchaseUnit: row.purchaseUnit || null,
        unitCost: si.lastPricePerStockUnit ?? row.cost ?? 0, fromSupplier: true,
      });
    }
    for (const row of byId.values()) {
      const id = String(row._id);
      if (excluded.has(id) || seen.has(id)) continue;
      out.push({
        ingredientId: id, name: row.name, unit: row.unit,
        packSize: row.packSize || null, purchaseUnit: row.purchaseUnit || null,
        unitCost: row.cost ?? 0, fromSupplier: false,
      });
    }
    const q = query.trim().toLowerCase();
    return q ? out.filter((o) => o.name.toLowerCase().includes(q)) : out;
  }, [stock, supplierItems, excludeIds, query]);

  function pick(o) {
    setOpen(false);
    setQuery('');
    onPick({ ingredientId: o.ingredientId, name: o.name, unit: o.unit, packSize: o.packSize, purchaseUnit: o.purchaseUnit, unitCost: o.unitCost });
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="mt-3 min-h-[44px] w-full rounded-lg border border-dashed border-slate-300 px-3 text-sm font-medium text-slate-700">
        + Add item
      </button>
    );
  }
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-2">
      <input autoFocus type="search" placeholder="Search items" value={query} onChange={(e) => setQuery(e.target.value)}
        className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm" />
      {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
      <ul role="listbox" aria-label="Items" className="mt-2 max-h-64 overflow-y-auto">
        {options.map((o) => (
          <li key={o.ingredientId} role="option" aria-selected="false" tabIndex={0}
            onClick={() => pick(o)} onKeyDown={(e) => { if (e.key === 'Enter') pick(o); }}
            className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-md px-2 text-sm hover:bg-slate-50">
            <span>{o.name}</span>
            <span className="text-xs text-slate-500">{o.fromSupplier ? 'This supplier · ' : ''}₹{Number(o.unitCost || 0).toFixed(2)}/{o.unit}</span>
          </li>
        ))}
        {options.length === 0 && <li className="px-2 py-3 text-sm text-slate-500">No items match.</li>}
      </ul>
      <button type="button" onClick={() => { setOpen(false); setQuery(''); }} className="mt-1 text-xs text-slate-500">Cancel</button>
    </div>
  );
}
