// client/src/components/owner/pnl/PnlManualAdjustments.jsx
import { useState, useEffect, useCallback } from 'react';
import { listPnlAdjustments, createPnlAdjustment, deletePnlAdjustment } from '../../../api/reports.js';

const GROUPS = [
  { value: 'operating', label: 'Rent & bills (operating)' },
  { value: 'labour', label: 'Staff pay (labour)' },
  { value: 'cogs', label: 'Stock / raw material (COGS)' },
  { value: 'other', label: 'Other' },
];
const rupee = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function PnlManualAdjustments({ restaurantId, from, to, onChange }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ label: '', amount: '', pnlGroup: 'operating', occurredAt: from });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!restaurantId || !from || !to) return;
    listPnlAdjustments(restaurantId, from, to).then(setItems).catch(() => setItems([]));
  }, [restaurantId, from, to]);

  useEffect(() => { load(); }, [load]);

  async function add(e) {
    e.preventDefault();
    if (busy || !form.label.trim() || !(Number(form.amount) > 0)) return;
    setBusy(true);
    try {
      await createPnlAdjustment(restaurantId, { ...form, amount: Number(form.amount) });
      setForm({ label: '', amount: '', pnlGroup: 'operating', occurredAt: from });
      load(); onChange?.();
    } finally { setBusy(false); }
  }

  async function remove(id) {
    await deletePnlAdjustment(restaurantId, id);
    load(); onChange?.();
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-3">
      <h3 className="text-sm font-semibold text-gray-800">Manual adjustments (off-POS / non-cash)</h3>
      <ul className="space-y-1">
        {items.map((a) => (
          <li key={a._id} className="flex items-center justify-between text-sm">
            <span>{a.label} <span className="text-gray-400">· {a.pnlGroup}</span></span>
            <span className="flex items-center gap-3">
              <span className="font-medium">{rupee(a.amount)}</span>
              <button onClick={() => remove(a._id)} className="text-red-600 text-xs">Remove</button>
            </span>
          </li>
        ))}
        {items.length === 0 && <li className="text-sm text-gray-400">No adjustments in this period.</li>}
      </ul>
      <form onSubmit={add} className="grid grid-cols-2 gap-2">
        <input className="border rounded px-2 py-1 text-sm" placeholder="Label (e.g. Depreciation)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        <input className="border rounded px-2 py-1 text-sm" type="number" placeholder="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <select className="border rounded px-2 py-1 text-sm" value={form.pnlGroup} onChange={(e) => setForm({ ...form, pnlGroup: e.target.value })}>
          {GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select>
        <input className="border rounded px-2 py-1 text-sm" type="date" value={form.occurredAt} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} />
        <button type="submit" disabled={busy} className="col-span-2 rounded bg-primary-600 text-white py-1.5 text-sm disabled:opacity-50">Add adjustment</button>
      </form>
    </div>
  );
}
