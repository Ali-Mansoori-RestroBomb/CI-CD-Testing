// Vendor ("Paid to") combobox for the expense form. Shows existing suppliers as you
// type; select one to fill name + supplierId; or create a brand-new vendor inline.
// Falls back to a plain text field if suppliers can't be loaded (e.g. no inventory access).
import { useState, useEffect, useRef } from 'react';
import { listSuppliers, createSupplier } from '../../../api/inventory.js';

export default function VendorPicker({ restaurantId, value, supplierId, onChange, label = 'Paid to', placeholder = 'Vendor / party' }) {
  const [vendors, setVendors] = useState([]);
  const [loadable, setLoadable] = useState(true);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!restaurantId) return;
    listSuppliers(restaurantId)
      .then(({ data }) => setVendors((data?.items || data || []).filter((v) => v && v.name)))
      .catch(() => setLoadable(false)); // no supplier access → plain text field
  }, [restaurantId]);

  useEffect(() => {
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const q = (value || '').trim().toLowerCase();
  const matches = q ? vendors.filter((v) => v.name.toLowerCase().includes(q)) : vendors;
  const exact = vendors.find((v) => v.name.trim().toLowerCase() === q);

  const pick = (v) => { onChange({ name: v.name, supplierId: v._id }); setOpen(false); };

  const createNew = async () => {
    const name = (value || '').trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const { data } = await createSupplier(restaurantId, { name });
      const v = data?._id ? data : { _id: data?.id, name };
      setVendors((vs) => [v, ...vs]);
      onChange({ name: v.name, supplierId: v._id });
      setOpen(false);
    } catch {
      // creation failed — keep the typed name as free text (supplierId cleared)
      onChange({ name, supplierId: null });
    } finally { setCreating(false); }
  };

  if (!loadable) {
    return (
      <label className="text-sm font-medium text-gray-700">
        {label}
        <input value={value || ''} onChange={(e) => onChange({ name: e.target.value, supplierId: null })}
          placeholder={placeholder}
          className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
      </label>
    );
  }

  return (
    <div ref={wrapRef} className="relative text-sm font-medium text-gray-700">
      {label}
      <input
        value={value || ''}
        onChange={(e) => { onChange({ name: e.target.value, supplierId: null }); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        autoComplete="off"
        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
        aria-label={label}
      />
      {supplierId && <span className="mt-0.5 block text-xs font-normal text-green-700">Saved vendor</span>}
      {open && (matches.length > 0 || ((value || '').trim() && !exact)) && (
        <ul role="listbox" className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
          {matches.slice(0, 8).map((v) => (
            <li key={v._id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(v); }}
                className="w-full px-3 py-2 text-left text-sm font-normal hover:bg-gray-50">
                {v.name}{v.phone ? <span className="text-gray-400"> · {v.phone}</span> : null}
              </button>
            </li>
          ))}
          {(value || '').trim() && !exact && (
            <li className="border-t border-gray-100">
              <button type="button" onMouseDown={(e) => { e.preventDefault(); createNew(); }} disabled={creating}
                className="w-full px-3 py-2 text-left text-sm font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50">
                {creating ? 'Creating…' : `+ Create vendor "${(value || '').trim()}"`}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
