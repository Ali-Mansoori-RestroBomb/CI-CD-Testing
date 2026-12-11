import { useEffect, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import { listSuppliersV2 } from '../../../../../api/suppliersV2.js';
import { createOrder } from '../../../../../api/purchasingV2.js';
import AddItemPicker from './AddItemPicker.jsx';

/**
 * Start a purchase order by hand (spec 2026-10-05 §8, #3): pick a supplier,
 * then the first item — the server needs at least one line to create a draft.
 * Everything else is added in the PO sheet that opens next.
 */
export default function NewOrderSheet({ rid, onClose, onCreated }) {
  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSuppliersV2(rid).then(({ data }) => setSuppliers(data?.suppliers || [])).catch(() => setSuppliers([]));
  }, [rid]);

  async function onPick(item) {
    setBusy(true); setError('');
    try {
      const { data } = await createOrder(rid, {
        supplierId: supplierId || null,
        source: 'manual',
        lines: [{ ingredientId: item.ingredientId, orderedQty: item.packSize || 1, unitCost: item.unitCost }],
      });
      onCreated(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not start the order');
    } finally { setBusy(false); }
  }

  return (
    <SheetShell title="New order" onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="new-order-supplier">Supplier</label>
      <select id="new-order-supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
        <option value="">No supplier yet</option>
        {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
      </select>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!busy && <AddItemPicker rid={rid} supplierId={supplierId || null} excludeIds={[]} onPick={onPick} />}
      {busy && <p className="mt-3 text-sm text-slate-500">Starting order…</p>}
    </SheetShell>
  );
}
