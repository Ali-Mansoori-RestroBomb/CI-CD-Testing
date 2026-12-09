// Category combobox for the expense form. Shows existing categories (for the current
// kind — expense vs withdrawal) as you type; pick one to fill categoryId, or type a new
// name and create it inline. If the name is left un-created, the form auto-creates it on
// save (see RecordExpenseForm.ensureCategoryId). Mirrors VendorPicker's UX.
import { useState, useEffect, useRef } from 'react';
import { createExpenseCategory } from '../../../api/expenses.js';

export default function CategoryPicker({
  restaurantId, kind, categories, value, categoryId, onChange, onCreated,
  label = 'Category', placeholder = 'Type or pick a category',
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  // Filter only once the user types after opening. Opening a box that already holds a
  // picked category must list every category, not just the one whose name is in the box.
  const [typed, setTyped] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const kindCats = (categories || []).filter((c) => c && c.name && c.kind === kind && !c.archived);
  const q = (value || '').trim().toLowerCase();
  const matches = typed && q ? kindCats.filter((c) => c.name.toLowerCase().includes(q)) : kindCats;
  const exact = kindCats.find((c) => c.name.trim().toLowerCase() === q);

  const pick = (c) => { onChange({ name: c.name, categoryId: String(c._id) }); setOpen(false); setTyped(false); };

  const createNew = async () => {
    const name = (value || '').trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const { data } = await createExpenseCategory(restaurantId, { name, kind });
      const cat = data?._id ? data : { _id: data?.id, name, kind };
      onCreated?.(cat);
      onChange({ name: cat.name, categoryId: String(cat._id) });
      setOpen(false);
    } catch (e) {
      // Already exists (case-insensitive) → pick the existing one instead of erroring.
      if (e?.response?.status === 409) {
        const existing = kindCats.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
        if (existing) { pick(existing); return; }
      }
      // Otherwise keep the typed name — the form will auto-create it on save.
      onChange({ name, categoryId: '' });
      setOpen(false);
    } finally { setCreating(false); }
  };

  return (
    <div ref={wrapRef} className="relative text-sm font-medium text-gray-700">
      {label}
      <input
        value={value || ''}
        onChange={(e) => { onChange({ name: e.target.value, categoryId: '' }); setOpen(true); setTyped(true); }}
        onFocus={(e) => { setOpen(true); setTyped(false); e.target.select(); }}
        placeholder={placeholder}
        autoComplete="off"
        aria-label={label}
        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
      />
      {categoryId && exact && <span className="mt-0.5 block text-xs font-normal text-green-700">Saved category</span>}
      {open && (matches.length > 0 || ((value || '').trim() && !exact)) && (
        <ul role="listbox" className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
          {matches.map((c) => (
            <li key={c._id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(c); }}
                className="w-full px-3 py-2 text-left text-sm font-normal hover:bg-gray-50">
                {c.name}
              </button>
            </li>
          ))}
          {typed && (value || '').trim() && !exact && (
            <li className="border-t border-gray-100">
              <button type="button" onMouseDown={(e) => { e.preventDefault(); createNew(); }} disabled={creating}
                className="w-full px-3 py-2 text-left text-sm font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50">
                {creating ? 'Creating…' : `+ Create category "${(value || '').trim()}"`}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
