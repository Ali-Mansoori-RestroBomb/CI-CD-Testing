/**
 * AllStock — searchable ingredient + preparation list with inline stock
 * adjustment and add/edit drawer.
 *
 * Design: orange primary #ea580c, orange-tint accents (active filter chips,
 * MADE tag), gray neutrals, amber LOW / red OUT badges.  Inline SVG icons,
 * no emoji.  ui-ux-pro-max data-dense dashboard style.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { getUnifiedInventory, adjustIngredientStock, quickPurchaseStock, produceBatch } from '../../../api/inventory.js';
import { listExpenseCategories } from '../../../api/expenses.js';
import axios from '../../../api/axiosInstance.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { stockStatus } from './stockStatus.js';

/* ─── Constants (copied from InventoryPage, not modified) ─────────────────── */

const INGREDIENT_CATEGORIES = [
  'Dairy', 'Produce', 'Vegetable', 'Dry Goods', 'Beverages',
  'Meat', 'Spices', 'Oils', 'Bakery', 'Other',
];
// Common restaurant inventory units (free-text combobox — owners can still type any custom one).
const UNITS = [
  // weight & volume
  'kg', 'g', 'litre', 'ml',
  // count
  'piece', 'dozen',
  // packaging / bulk purchasing
  'pack', 'packet', 'box', 'carton', 'crate', 'bag', 'sack',
  'bottle', 'can', 'tin', 'jar', 'pouch', 'tray', 'bundle', 'bunch', 'roll',
  // kitchen / portioning
  'plate', 'portion', 'cup', 'tbsp', 'tsp', 'scoop', 'glass', 'slice', 'loaf',
  // bulk weight
  'quintal',
];

/**
 * UnitCombobox — free-text unit input with a dropdown that opens on click/focus
 * and shows the FULL option list even when a value is already selected (clicking
 * a selected "kg" still reveals every unit). Typing filters; any custom unit is allowed.
 */
function UnitCombobox({ id, value, onChange, options }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  useEffect(() => {
    function onDown(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  const q = (value || '').trim().toLowerCase();
  const exact = options.some((o) => o.toLowerCase() === q);
  // Empty or an exact match (a chosen value) → show all; partial typing → filter.
  const filtered = !q || exact ? options : options.filter((o) => o.toLowerCase().includes(q));
  return (
    <div ref={wrapRef} className="relative">
      <input
        id={id}
        aria-label="Unit"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        required
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
        placeholder="e.g. kg, litre, crate..."
        className="w-full rounded-lg border border-gray-300 px-3 py-2 pr-8 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
      />
      <svg className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M6 8l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {open && filtered.length > 0 && (
        <ul role="listbox" className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg ring-1 ring-black/5">
          {filtered.map((u) => (
            <li key={u} role="option" aria-selected={u === value}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(u); setOpen(false); }}
                className={`block w-full px-3 py-2 text-left text-sm transition-colors hover:bg-orange-50 focus-visible:bg-orange-50 focus-visible:outline-none ${u === value ? 'bg-orange-50 font-semibold text-orange-700' : 'text-gray-800'}`}
              >
                {u}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NUM_INPUT_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none ' +
  '[&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

/**
 * fmtQty — round to 2 dp and strip trailing zeros for display only.
 * Stored values remain precise; only the rendered string is rounded.
 *   38.9234 → "38.92"  |  30 → "30"  |  23.255 → "23.26"  |  null → "0"
 */
function fmtQty(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return parseFloat(num.toFixed(2)).toString();
}

/* ─── Inline SVG icons ───────────────────────────────────────────────────── */

function IconSearch() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4 text-gray-400" aria-hidden>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconArrowLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function IconPencil() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5" aria-hidden>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function IconPackage() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <line x1="16.5" y1="9.4" x2="7.5" y2="4.21" />
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

function IconFlask() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <path d="M9 3h6v7l3.5 7H5.5L9 10V3z" />
      <line x1="9" y1="3" x2="15" y2="3" />
    </svg>
  );
}

function IconRemove() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

/* ─── Ingredient add/edit drawer ─────────────────────────────────────────── */

function emptyForm() {
  return {
    name: '',
    unit: 'kg',
    category: 'Other',
    supplierId: '',
    currentStock: '',
    minimumStock: '',
    costPerUnit: '',
    expiryDate: '',
    // new fields
    kind: 'bought',
    purchase: { unit: '', stockPerUnit: '', packLabel: '' },
    isPackaging: false,
    productionRecipe: { components: [], batchYield: '' },
  };
}

/** Returns a fresh empty component row for the Made recipe builder */
function emptyComponent() {
  return { ingredientId: '', quantity: '' };
}

function toDateInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function IngredientDrawer({ open, onClose, restaurantId, editingItem, suppliers, onSaved, knownUnits = [], allIngredients = [] }) {
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Category state: API-loaded list + inline "new category" UI
  const [apiCategories, setApiCategories] = useState([]); // [{ _id, name }]
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategorySaving, setNewCategorySaving] = useState(false);
  const [newCategoryError, setNewCategoryError] = useState('');

  // Fetch API categories on drawer open
  useEffect(() => {
    if (!open || !restaurantId) return;
    setCategoryLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/inventory/categories`)
      .then((res) => {
        const cats = Array.isArray(res.data) ? res.data : [];
        setApiCategories(cats);
      })
      .catch(() => {})
      .finally(() => setCategoryLoading(false));
  }, [open, restaurantId]);

  // Merged category list: default names + API names, deduped, in order
  const allCategoryOptions = useMemo(() => {
    const apiNames = apiCategories.map((c) => c.name);
    const merged = [...INGREDIENT_CATEGORIES];
    for (const n of apiNames) {
      if (!merged.includes(n)) merged.push(n);
    }
    return merged;
  }, [apiCategories]);

  // Sync form when editing item changes
  useEffect(() => {
    if (!open) return;
    if (editingItem) {
      setForm({
        name: editingItem.name || '',
        unit: editingItem.unit || 'kg',
        category: editingItem.category || 'Other',
        supplierId: editingItem.supplierId?._id || editingItem.supplierId || '',
        currentStock: editingItem.currentStock ?? '',
        minimumStock: editingItem.minimumStock ?? '',
        costPerUnit: editingItem.costPerUnit ?? '',
        expiryDate: toDateInputValue(editingItem.expiryDate),
        // new fields
        kind: editingItem.kind || 'bought',
        purchase: editingItem.purchase
          ? { ...editingItem.purchase }
          : { unit: '', stockPerUnit: '', packLabel: '' },
        isPackaging: editingItem.isPackaging || false,
        productionRecipe: editingItem.productionRecipe
          ? {
              components: (editingItem.productionRecipe.components || []).map((c) => ({
                ingredientId: c.ingredientId?._id || c.ingredientId || '',
                quantity: c.quantity ?? '',
              })),
              batchYield: editingItem.productionRecipe.batchYield ?? '',
            }
          : { components: [], batchYield: '' },
      });
    } else {
      setForm(emptyForm());
    }
    setError('');
    setShowNewCategory(false);
    setNewCategoryName('');
    setNewCategoryError('');
  }, [open, editingItem]);

  const handleAddNewCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    setNewCategorySaving(true);
    setNewCategoryError('');
    try {
      const res = await axios.post(
        `/restaurants/${restaurantId}/inventory/categories`,
        { name: trimmed }
      );
      const created = res.data;
      setApiCategories((prev) => [...prev, created]);
      setForm((p) => ({ ...p, category: trimmed }));
      setShowNewCategory(false);
      setNewCategoryName('');
    } catch (err) {
      setNewCategoryError(err.response?.data?.error || 'Failed to create category');
    } finally {
      setNewCategorySaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);

    // Determine categoryId from API categories (if known)
    const matchedCat = apiCategories.find((c) => c.name === form.category);

    const payload = {
      name: form.name,
      unit: form.unit.trim(),
      category: form.category,
      currentStock: Number(form.currentStock) || 0,
      minimumStock: Number(form.minimumStock) || 0,
      costPerUnit: Number(form.costPerUnit) || 0,
      expiryDate: form.expiryDate ? form.expiryDate : null,
      kind: form.kind,
    };
    if (matchedCat?._id) payload.categoryId = matchedCat._id;
    if (form.supplierId) payload.supplierId = form.supplierId;

    if (form.kind === 'bought') {
      // Include pack-size if any field is filled
      const hasPurchase =
        form.purchase.unit.trim() ||
        form.purchase.stockPerUnit !== '' ||
        form.purchase.packLabel.trim();
      if (hasPurchase) {
        payload.purchase = {
          unit: form.purchase.unit.trim(),
          stockPerUnit: Number(form.purchase.stockPerUnit) || 0,
          packLabel: form.purchase.packLabel.trim(),
        };
      }
      payload.isPackaging = form.isPackaging;
    } else {
      // Made: include production recipe
      const components = form.productionRecipe.components
        .filter((c) => c.ingredientId && c.quantity !== '')
        .map((c) => ({
          ingredientId: c.ingredientId,
          quantity: Number(c.quantity),
        }));
      payload.productionRecipe = {
        components,
        batchYield: Number(form.productionRecipe.batchYield) || 0,
      };
    }

    try {
      if (editingItem?._id) {
        await axios.patch(
          `/restaurants/${restaurantId}/inventory/ingredients/${editingItem._id}`,
          payload
        );
      } else {
        await axios.post(
          `/restaurants/${restaurantId}/inventory/ingredients`,
          payload
        );
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const set = (field, value) => setForm((p) => ({ ...p, [field]: value }));

  const setPurchase = (field, value) =>
    setForm((p) => ({ ...p, purchase: { ...p.purchase, [field]: value } }));

  const setRecipe = (field, value) =>
    setForm((p) => ({ ...p, productionRecipe: { ...p.productionRecipe, [field]: value } }));

  const addComponent = () =>
    setForm((p) => ({
      ...p,
      productionRecipe: {
        ...p.productionRecipe,
        components: [...p.productionRecipe.components, emptyComponent()],
      },
    }));

  const removeComponent = (idx) =>
    setForm((p) => ({
      ...p,
      productionRecipe: {
        ...p.productionRecipe,
        components: p.productionRecipe.components.filter((_, i) => i !== idx),
      },
    }));

  const setComponent = (idx, field, value) =>
    setForm((p) => ({
      ...p,
      productionRecipe: {
        ...p.productionRecipe,
        components: p.productionRecipe.components.map((c, i) =>
          i === idx ? { ...c, [field]: value } : c
        ),
      },
    }));

  if (!open) return null;

  // All units seen in current ingredients (passed via props or from form state)
  // — datalist is built from UNITS + any custom unit already in form

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/30"
        aria-hidden
        onClick={onClose}
      />
      {/* Drawer */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="allstock-drawer-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 py-3">
          <div className="min-w-0 pr-2">
            <h2
              id="allstock-drawer-title"
              className="text-base font-semibold text-gray-900"
            >
              {editingItem ? `Edit: ${editingItem.name}` : 'Add ingredient'}
            </h2>
            <p className="mt-0.5 text-sm text-gray-500">
              {editingItem
                ? 'Update the details below, then save.'
                : 'Enter details for the new ingredient.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="shrink-0 cursor-pointer rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {error && (
            <Alert variant="danger" className="mb-4">
              {error}
            </Alert>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">

            {/* ── Bought / Made toggle ──────────────────────────────────── */}
            <div>
              <p className="mb-1.5 text-sm font-medium text-gray-700">Type</p>
              <div className="flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 gap-0.5">
                <button
                  type="button"
                  aria-pressed={form.kind === 'bought'}
                  onClick={() => set('kind', 'bought')}
                  className={`flex-1 cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    form.kind === 'bought'
                      ? 'bg-white text-orange-700 shadow-sm ring-1 ring-orange-200'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  Bought
                </button>
                <button
                  type="button"
                  aria-pressed={form.kind === 'made'}
                  onClick={() => set('kind', 'made')}
                  className={`flex-1 cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    form.kind === 'made'
                      ? 'bg-white text-orange-700 shadow-sm ring-1 ring-orange-200'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  Made
                </button>
              </div>
              <p className="mt-1 text-xs text-gray-400">
                {form.kind === 'bought'
                  ? 'You purchase this item from a supplier.'
                  : 'You produce this in-house from other ingredients.'}
              </p>
            </div>

            {/* Name */}
            <div>
              <label
                htmlFor="as-name"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Name *
              </label>
              <input
                id="as-name"
                aria-label="Name"
                required
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            {/* Unit — combobox: datalist with defaults + known custom units */}
            <div>
              <label
                htmlFor="as-unit"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Unit *
              </label>
              <UnitCombobox
                id="as-unit"
                value={form.unit}
                onChange={(v) => set('unit', v)}
                options={[...new Set([...UNITS, ...knownUnits])]}
              />
              <p className="mt-1 text-xs text-gray-400">
                Pick from the list or type a custom unit (e.g. crate, tray, sack).
              </p>
            </div>

            {/* Category — select from merged list + inline new category */}
            <div>
              <label
                htmlFor="as-category"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Category
              </label>
              {categoryLoading ? (
                <div className="h-9 w-full animate-pulse rounded-lg bg-gray-100" />
              ) : (
                <select
                  id="as-category"
                  value={showNewCategory ? '__new__' : form.category}
                  onChange={(e) => {
                    if (e.target.value === '__new__') {
                      setShowNewCategory(true);
                    } else {
                      setShowNewCategory(false);
                      set('category', e.target.value);
                    }
                  }}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
                >
                  {allCategoryOptions.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  <option value="__new__">+ New category...</option>
                </select>
              )}

              {/* Inline new category input */}
              {showNewCategory && (
                <div className="mt-2 space-y-1.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      aria-label="New category name"
                      placeholder="Category name"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddNewCategory(); } }}
                      className="flex-1 rounded-lg border border-orange-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleAddNewCategory}
                      disabled={newCategorySaving || !newCategoryName.trim()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-orange-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {newCategorySaving ? 'Saving...' : 'Add'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowNewCategory(false); setNewCategoryName(''); setNewCategoryError(''); }}
                      className="cursor-pointer rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 transition hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                  </div>
                  {newCategoryError && (
                    <p className="text-xs text-red-600">{newCategoryError}</p>
                  )}
                </div>
              )}
            </div>

            {/* Supplier (optional) */}
            {suppliers.length > 0 && (
              <div>
                <label
                  htmlFor="as-supplier"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  Supplier (optional)
                </label>
                <select
                  id="as-supplier"
                  value={form.supplierId}
                  onChange={(e) => set('supplierId', e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
                >
                  <option value="">None</option>
                  {suppliers.map((s) => (
                    <option key={s._id} value={s._id}>{s.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Current Stock */}
            <div>
              <label
                htmlFor="as-current"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Current Stock
              </label>
              <input
                id="as-current"
                type="number"
                min={0}
                step="any"
                className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 ${NUM_INPUT_CLASS}`}
                value={form.currentStock}
                onChange={(e) => set('currentStock', e.target.value)}
              />
            </div>

            {/* Minimum Stock */}
            <div>
              <label
                htmlFor="as-min"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Minimum Stock
              </label>
              <input
                id="as-min"
                type="number"
                min={0}
                step="any"
                className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 ${NUM_INPUT_CLASS}`}
                value={form.minimumStock}
                onChange={(e) => set('minimumStock', e.target.value)}
              />
            </div>

            {/* Cost per Unit */}
            <div>
              <label
                htmlFor="as-cost"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Cost per Unit (Rs.)
              </label>
              <input
                id="as-cost"
                type="number"
                min={0}
                step="any"
                className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 ${NUM_INPUT_CLASS}`}
                value={form.costPerUnit}
                onChange={(e) => set('costPerUnit', e.target.value)}
              />
            </div>

            {/* Expiry Date (optional) */}
            <div>
              <label
                htmlFor="as-expiry"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Expiry Date (optional)
              </label>
              <input
                id="as-expiry"
                type="date"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
                value={form.expiryDate}
                onChange={(e) => set('expiryDate', e.target.value)}
              />
            </div>

            {/* ── Bought: pack-size + isPackaging ──────────────────────── */}
            {form.kind === 'bought' && (
              <div className="rounded-lg border border-orange-100 bg-orange-50/60 p-3 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">
                  Pack size (optional)
                </p>

                {/* Purchase unit */}
                <div>
                  <label
                    htmlFor="as-pu-unit"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    Purchase unit
                  </label>
                  <input
                    id="as-pu-unit"
                    aria-label="Purchase unit"
                    type="text"
                    placeholder='e.g. box, crate, carton'
                    value={form.purchase.unit}
                    onChange={(e) => setPurchase('unit', e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                  <p className="mt-1 text-xs text-gray-400">
                    What you order from the supplier (e.g. &ldquo;box&rdquo;).
                  </p>
                </div>

                {/* Stock per unit */}
                <div>
                  <label
                    htmlFor="as-pu-spu"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    Stock per unit
                  </label>
                  <input
                    id="as-pu-spu"
                    aria-label="Stock per unit"
                    type="number"
                    min={0}
                    step="any"
                    placeholder="e.g. 9.6"
                    value={form.purchase.stockPerUnit}
                    onChange={(e) => setPurchase('stockPerUnit', e.target.value)}
                    className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
                  />
                  <p className="mt-1 text-xs text-gray-400">
                    How many {form.unit || 'stock units'} are in one {form.purchase.unit || 'purchase unit'}.
                  </p>
                </div>

                {/* Pack label */}
                <div>
                  <label
                    htmlFor="as-pu-label"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    Pack label
                  </label>
                  <input
                    id="as-pu-label"
                    aria-label="Pack label"
                    type="text"
                    placeholder='e.g. 12 × 800g'
                    value={form.purchase.packLabel}
                    onChange={(e) => setPurchase('packLabel', e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                  <p className="mt-1 text-xs text-gray-400">
                    Display-only label shown on purchase orders (e.g. &ldquo;12 × 800g&rdquo;).
                  </p>
                </div>

                {/* isPackaging checkbox */}
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    id="as-is-packaging"
                    aria-label="This is packaging or a consumable"
                    type="checkbox"
                    checked={form.isPackaging}
                    onChange={(e) => set('isPackaging', e.target.checked)}
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded border-gray-300 accent-orange-600"
                  />
                  <div>
                    <span className="text-sm font-medium text-gray-700">
                      This is packaging / a consumable
                    </span>
                    <p className="text-xs text-gray-400">
                      Tag packaging materials (cups, lids, bags) so they are kept separate
                      from food ingredients in pickers.
                    </p>
                  </div>
                </label>
              </div>
            )}

            {/* ── Made: production recipe builder ──────────────────────── */}
            {form.kind === 'made' && (
              <div className="rounded-lg border border-orange-100 bg-orange-50/60 p-3 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">
                  Production recipe
                </p>

                {/* Batch yield */}
                <div>
                  <label
                    htmlFor="as-batch-yield"
                    className="mb-1 block text-sm font-medium text-gray-700"
                  >
                    Batch yield
                    {form.unit && (
                      <span className="ml-1 font-normal text-gray-400">({form.unit})</span>
                    )}
                  </label>
                  <input
                    id="as-batch-yield"
                    aria-label="Batch yield"
                    type="number"
                    min={0.001}
                    step="any"
                    placeholder="e.g. 6"
                    value={form.productionRecipe.batchYield}
                    onChange={(e) => setRecipe('batchYield', e.target.value)}
                    className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
                  />
                  <p className="mt-1 text-xs text-gray-400">
                    How much this item is produced per batch (in its own stock unit).
                  </p>
                </div>

                {/* Component rows */}
                <div>
                  <p className="mb-2 text-sm font-medium text-gray-700">Components</p>
                  {form.productionRecipe.components.length === 0 && (
                    <p className="mb-2 text-xs text-gray-400">
                      No components yet. Add the ingredients consumed per batch below.
                    </p>
                  )}
                  <div className="space-y-2">
                    {form.productionRecipe.components.map((comp, idx) => (
                      <div key={idx} className="flex items-end gap-2">
                        {/* Ingredient select */}
                        <div className="flex-1 min-w-0">
                          <label
                            htmlFor={`as-comp-ing-${idx}`}
                            className="mb-1 block text-xs font-medium text-gray-600"
                          >
                            Ingredient
                          </label>
                          <select
                            id={`as-comp-ing-${idx}`}
                            aria-label="Ingredient"
                            value={comp.ingredientId}
                            onChange={(e) => setComponent(idx, 'ingredientId', e.target.value)}
                            className="w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                          >
                            <option value="">Select ingredient…</option>
                            {allIngredients
                              .filter((i) => i._id !== editingItem?._id)
                              .map((i) => (
                                <option key={i._id} value={i._id}>
                                  {i.name} ({i.unit})
                                </option>
                              ))}
                          </select>
                        </div>

                        {/* Quantity */}
                        <div className="w-24 shrink-0">
                          <label
                            htmlFor={`as-comp-qty-${idx}`}
                            className="mb-1 block text-xs font-medium text-gray-600"
                          >
                            Quantity
                          </label>
                          <input
                            id={`as-comp-qty-${idx}`}
                            aria-label="Quantity"
                            type="number"
                            min={0.001}
                            step="any"
                            placeholder="0"
                            value={comp.quantity}
                            onChange={(e) => setComponent(idx, 'quantity', e.target.value)}
                            className={`w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
                          />
                        </div>

                        {/* Remove row */}
                        <button
                          type="button"
                          aria-label={`Remove component ${idx + 1}`}
                          onClick={() => removeComponent(idx)}
                          className="mb-0 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-gray-200 text-gray-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                        >
                          <IconRemove />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={addComponent}
                    className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-lg border border-dashed border-orange-300 px-3 py-1.5 text-sm font-medium text-orange-700 transition hover:bg-orange-50"
                  >
                    <IconPlus />
                    Add component
                  </button>
                </div>
              </div>
            )}

            {/* Footer actions */}
            <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                loading={saving}
                className="bg-orange-600 hover:bg-orange-700 focus:ring-orange-500"
              >
                {editingItem ? 'Update' : 'Add'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

/* ─── Inline stock stepper cell ──────────────────────────────────────────── */

/**
 * StockCell — inline ±/number stepper.
 *
 * Fix 1: Does NOT call onSaved (which triggered a full page reload).
 *         On success it calls onStockChange(itemId, newNum) to patch only
 *         that item's value in the parent's ingredients/preparations state.
 *         On API failure it calls onLoadFallback() to resync from server.
 *
 * Fix 4: Seeds the input with the rounded display value (fmtQty).
 */
function StockCell({ item, restaurantId, onStockChange, onLoadFallback }) {
  const [value, setValue] = useState(fmtQty(item.currentStock));
  const [saving, setSaving] = useState(false);

  // Keep in sync when parent pushes an optimistic or server-fresh value
  useEffect(() => {
    setValue(fmtQty(item.currentStock));
  }, [item.currentStock]);

  const save = useCallback(
    (newVal) => {
      const num = Number(newVal);
      if (!Number.isFinite(num) || num === item.currentStock) return;
      setSaving(true);
      adjustIngredientStock(restaurantId, item._id, num)
        .then(() => onStockChange(item._id, num))
        .catch(() => onLoadFallback())
        .finally(() => setSaving(false));
    },
    [restaurantId, item._id, item.currentStock, onStockChange, onLoadFallback]
  );

  const decrement = () => {
    const next = Math.max(0, Number(value) - 1);
    setValue(fmtQty(next));
    save(next);
  };

  const increment = () => {
    const next = Number(value) + 1;
    setValue(fmtQty(next));
    save(next);
  };

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-label={`Decrease stock for ${item.name}`}
        onClick={decrement}
        disabled={saving || Number(value) <= 0}
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40 transition-colors"
      >
        <span aria-hidden className="text-base leading-none">-</span>
      </button>
      <input
        type="number"
        aria-label={`Current stock for ${item.name}`}
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => save(Number(value))}
        disabled={saving}
        className={`w-16 rounded-md border border-gray-300 px-2 py-1 text-center text-sm text-gray-900 ${NUM_INPUT_CLASS}`}
      />
      <button
        type="button"
        aria-label={`Increase stock for ${item.name}`}
        onClick={increment}
        disabled={saving}
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-40 transition-colors"
      >
        <span aria-hidden className="text-base leading-none">+</span>
      </button>
      <span className="ml-1 text-xs text-gray-500">{item.unit}</span>
    </div>
  );
}

/* ─── Stock status badge ─────────────────────────────────────────────────── */

function StockStatusBadge({ item }) {
  const status = stockStatus(item);
  if (status === 'out') {
    return (
      <Badge variant="danger" className="text-[10px] px-1.5 py-0">
        OUT
      </Badge>
    );
  }
  if (status === 'low') {
    return (
      <Badge variant="warning" className="text-[10px] px-1.5 py-0">
        LOW
      </Badge>
    );
  }
  return null;
}

/* ─── Inline price cell ──────────────────────────────────────────────────── */

/**
 * PriceCell — mirrors StockCell's pattern for costPerUnit.
 *
 * Design:
 *  - Shows ₹{fmtQty(costPerUnit)}/{unit} when idle.
 *  - Click or focus → becomes a number input.
 *  - On blur/Enter → PATCH /inventory/ingredients/:id { costPerUnit }
 *  - On success → calls onPriceChange(itemId, newCost) (optimistic, no refetch).
 *  - Preparations: read-only em dash (no editor).
 */
function PriceCell({ item, restaurantId, onPriceChange }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(fmtQty(item.costPerUnit));
  const [saving, setSaving] = useState(false);

  // Keep in sync when parent pushes a new value
  useEffect(() => {
    setValue(fmtQty(item.costPerUnit));
  }, [item.costPerUnit]);

  const commit = useCallback(() => {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) {
      setValue(fmtQty(item.costPerUnit)); // revert invalid
      setEditing(false);
      return;
    }
    if (num === item.costPerUnit) {
      setEditing(false);
      return;
    }
    setSaving(true);
    axios
      .patch(`/restaurants/${restaurantId}/inventory/ingredients/${item._id}`, {
        costPerUnit: num,
      })
      .then(() => {
        onPriceChange(item._id, num);
      })
      .catch(() => {
        // revert on failure
        setValue(fmtQty(item.costPerUnit));
      })
      .finally(() => {
        setSaving(false);
        setEditing(false);
      });
  }, [value, item._id, item.costPerUnit, restaurantId, onPriceChange]);

  if (editing) {
    return (
      <div className="flex items-center gap-1">
        <span className="text-xs text-gray-500">&#8377;</span>
        <input
          type="number"
          aria-label={`Price per unit for ${item.name}`}
          inputMode="decimal"
          min={0}
          step="any"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { setValue(fmtQty(item.costPerUnit)); setEditing(false); }
          }}
          disabled={saving}
          className={`w-20 rounded-md border border-orange-400 px-2 py-1 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
        />
        <span className="text-xs text-gray-400">/{item.unit}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-label={`Edit price for ${item.name}`}
      onClick={() => { setValue(fmtQty(item.costPerUnit)); setEditing(true); }}
      className="cursor-pointer rounded px-1 py-0.5 text-sm text-gray-600 hover:bg-orange-50 hover:text-orange-700 transition-colors"
      title="Click to edit price"
    >
      {item.costPerUnit != null && item.costPerUnit > 0 ? (
        <span>&#8377;{fmtQty(item.costPerUnit)}/{item.unit}</span>
      ) : (
        <span className="text-gray-400">—</span>
      )}
    </button>
  );
}

/* ─── Filter chip ────────────────────────────────────────────────────────── */

function FilterChip({ label, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`cursor-pointer rounded-full px-3 py-1 text-sm font-medium transition-colors ${
        active
          ? 'bg-orange-100 text-orange-700 ring-1 ring-orange-300'
          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
      }`}
    >
      {label}
    </button>
  );
}

/* ─── Sort + merge helpers ───────────────────────────────────────────────── */

function stockPriority(item) {
  const status = stockStatus(item);
  if (status === 'out') return 0; // OUT first
  if (status === 'low') return 1; // LOW second
  return 2; // OK last
}

/* ─── Quick Add Stock drawer ─────────────────────────────────────────────── */

/**
 * QuickAddStockDrawer — records a PURCHASE delta on an existing ingredient.
 *
 * Design intent (ui-ux-pro-max data-dense / flat / orange primary):
 *  - Compact single-column form; no decoration.
 *  - Helper text explicitly distinguishes this from the inline ± stepper
 *    (which is a manual adjustment) so owners don't confuse the two.
 *  - All fields except ingredientId + quantity are optional.
 *  - On success: parent refetches list, drawer closes, brief success banner.
 *
 * Accessibility: role=dialog, aria-modal, aria-labelledby, focus-trapped via
 * natural tab order; Escape / backdrop click → cancel.
 */
function emptyQP() {
  return { ingredientId: '', quantity: '', unitCost: '', note: '', logAsExpense: false, expenseAmount: '', expenseCategoryId: '' };
}

function QuickAddStockDrawer({ open, onClose, restaurantId, ingredients, preselectedId, onSaved }) {
  const [form, setForm] = useState(emptyQP());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [expenseCategories, setExpenseCategories] = useState([]);

  // Reset & pre-select whenever the drawer opens
  useEffect(() => {
    if (!open) return;
    setForm({ ...emptyQP(), ingredientId: preselectedId || '' });
    setError('');
    setSuccess('');
  }, [open, preselectedId]);

  // Expense categories for the optional "also log as expense" section.
  useEffect(() => {
    if (!open || expenseCategories.length) return;
    listExpenseCategories(restaurantId)
      .then(({ data }) => setExpenseCategories((data?.categories || []).filter((c) => c.kind === 'expense' && !c.archived)))
      .catch(() => setExpenseCategories([]));
  }, [open, restaurantId, expenseCategories.length]);

  // Escape key closes
  useEffect(() => {
    if (!open) return;
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  const set = (field, value) => setForm((p) => ({ ...p, [field]: value }));

  const qtyNum = Number(form.quantity);
  const qtyValid = Number.isFinite(qtyNum) && qtyNum > 0;
  const submitDisabled = saving || !form.ingredientId || !qtyValid;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitDisabled) return;
    setError('');
    setSuccess('');
    setSaving(true);
    const body = {
      ingredientId: form.ingredientId,
      quantity: qtyNum,
    };
    const unitCostNum = Number(form.unitCost);
    if (form.unitCost !== '' && Number.isFinite(unitCostNum) && unitCostNum > 0) {
      body.unitCost = unitCostNum;
    }
    if (form.note.trim()) body.note = form.note.trim();

    // Optional: also book this purchase as a cash expense (adds it to the expense ledger,
    // reversible on void). Stock is already added by quick-purchase — no double count.
    const expAmt = Number(form.expenseAmount);
    if (form.logAsExpense && Number.isFinite(expAmt) && expAmt > 0 && form.expenseCategoryId) {
      body.logAsExpense = true;
      body.expenseAmount = expAmt;
      body.expenseCategoryId = form.expenseCategoryId;
      body.paymentMode = 'cash';
    }

    try {
      await quickPurchaseStock(restaurantId, body);
      setSuccess('Stock added successfully.');
      onSaved();
      // Brief success flash then close
      setTimeout(() => onClose(), 900);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add stock');
    } finally {
      setSaving(false);
    }
  };

  // Selected ingredient (for unit display)
  const selectedIng = ingredients.find((i) => i._id === form.ingredientId);

  if (!open) return null;

  return (
    <>
      {/* Backdrop — 40% black per ui-ux-pro-max scrim guidance */}
      <div
        className="fixed inset-0 z-40 bg-black/40"
        aria-hidden
        onClick={onClose}
      />
      {/* Drawer panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="qas-drawer-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col border-l border-gray-200 bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 py-3">
          <div className="min-w-0 pr-2">
            <h2
              id="qas-drawer-title"
              className="text-base font-semibold text-gray-900"
            >
              Add stock
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Records a purchase — adds to current stock and updates cost history.
              To adjust without logging a purchase, use the &plusmn; stepper in the table.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close add stock drawer"
            className="shrink-0 cursor-pointer rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          {success && (
            <div role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
              {success}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Ingredient select — required */}
            <div>
              <label
                htmlFor="qas-ingredient"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Ingredient *
              </label>
              <select
                id="qas-ingredient"
                required
                value={form.ingredientId}
                onChange={(e) => set('ingredientId', e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              >
                <option value="">Select an ingredient…</option>
                {ingredients.map((ing) => (
                  <option key={ing._id} value={ing._id}>
                    {ing.name} ({ing.unit})
                  </option>
                ))}
              </select>
            </div>

            {/* Quantity — required, >0 */}
            <div>
              <label
                htmlFor="qas-quantity"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Quantity to add *
                {selectedIng && (
                  <span className="ml-1 font-normal text-gray-400">
                    ({selectedIng.unit})
                  </span>
                )}
              </label>
              <input
                id="qas-quantity"
                type="number"
                min="0.001"
                step="any"
                required
                placeholder="e.g. 5"
                value={form.quantity}
                onChange={(e) => set('quantity', e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:outline-none focus:ring-2 ${
                  form.quantity !== '' && !qtyValid
                    ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20'
                    : 'border-gray-300 focus:border-orange-500 focus:ring-orange-500/20'
                } ${NUM_INPUT_CLASS}`}
                aria-describedby="qas-quantity-help"
              />
              {form.quantity !== '' && !qtyValid && (
                <p id="qas-quantity-help" className="mt-1 text-xs text-red-600">
                  Enter a quantity greater than 0.
                </p>
              )}
            </div>

            {/* Unit cost — optional, updates ingredient's costPerUnit */}
            <div>
              <label
                htmlFor="qas-unit-cost"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Unit cost &#8377;/unit
                <span className="ml-1 font-normal text-gray-400">(optional)</span>
              </label>
              <input
                id="qas-unit-cost"
                type="number"
                min="0"
                step="any"
                placeholder="e.g. 60"
                value={form.unitCost}
                onChange={(e) => set('unitCost', e.target.value)}
                className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
                aria-describedby="qas-cost-help"
              />
              <p id="qas-cost-help" className="mt-1 text-xs text-gray-400">
                If provided, updates the ingredient&apos;s cost per unit going forward.
              </p>
            </div>

            {/* Note — optional */}
            <div>
              <label
                htmlFor="qas-note"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Note
                <span className="ml-1 font-normal text-gray-400">(optional)</span>
              </label>
              <input
                id="qas-note"
                type="text"
                maxLength={500}
                placeholder="e.g. Weekly milk delivery"
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            {/* Also log as expense — books the cash spend in the expense ledger */}
            <div className="rounded-lg border border-gray-200 p-3">
              <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                <input type="checkbox" checked={form.logAsExpense}
                  onChange={(e) => set('logAsExpense', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300" />
                Also log this as a cash expense
              </label>
              {form.logAsExpense && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <input type="number" min="0" step="0.01" placeholder="Amount paid ₹"
                    value={form.expenseAmount} onChange={(e) => set('expenseAmount', e.target.value)}
                    className={`rounded-lg border border-gray-300 px-3 py-2 text-sm ${NUM_INPUT_CLASS}`} aria-label="Expense amount" />
                  <select value={form.expenseCategoryId} onChange={(e) => set('expenseCategoryId', e.target.value)}
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm" aria-label="Expense category">
                    <option value="">Category…</option>
                    {expenseCategories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                  </select>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="cursor-pointer rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitDisabled}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-700 focus:outline-none focus:ring-2 focus:ring-orange-500/40 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <>
                    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Adding…
                  </>
                ) : (
                  <>
                    <IconPackage />
                    Add stock
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

/* ─── Make Batch modal ───────────────────────────────────────────────────── */

/**
 * MakeBatchModal — prompts owner for N batches, shows a consume/produce preview,
 * then calls produceBatch(rid, item._id, { batches: N }) on confirm.
 *
 * Design: compact centered modal, orange accents, no emoji, inline SVG.
 * Accessible: role=dialog, aria-modal, aria-labelledby, Escape closes.
 */
function MakeBatchModal({ open, onClose, restaurantId, item, allIngredients, onSuccess }) {
  const [batches, setBatches] = useState('1');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Reset on open
  useEffect(() => {
    if (!open) return;
    setBatches('1');
    setError('');
  }, [open]);

  // Escape key
  useEffect(() => {
    if (!open) return;
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open || !item) return null;

  const recipe = item.productionRecipe;
  const n = Math.max(0, Number(batches) || 0);
  const produced = (recipe?.batchYield || 0) * n;

  const componentLines = (recipe?.components || []).map((c) => {
    const ing = allIngredients.find(
      (i) => i._id === (c.ingredientId?._id || c.ingredientId)
    );
    return {
      name: ing ? ing.name : c.ingredientId,
      unit: ing ? ing.unit : '',
      consume: c.quantity * n,
    };
  });

  const canConfirm = n > 0 && !saving;

  const handleConfirm = async () => {
    setSaving(true);
    setError('');
    try {
      await produceBatch(restaurantId, item._id, { batches: n });
      onSuccess(item._id);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to produce batch');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* Scrim */}
      <div
        className="fixed inset-0 z-50 bg-black/40"
        aria-hidden
        onClick={onClose}
      />
      {/* Modal */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mkb-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-full max-w-sm rounded-xl border border-gray-200 bg-white shadow-2xl">
          {/* Header */}
          <div className="flex items-start justify-between gap-2 border-b border-gray-200 px-5 py-4">
            <div>
              <h2 id="mkb-title" className="text-base font-semibold text-gray-900">
                Make batch
              </h2>
              <p className="mt-0.5 text-sm text-gray-500">{item.name}</p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="shrink-0 cursor-pointer rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
            >
              <IconClose />
            </button>
          </div>

          {/* Body */}
          <div className="px-5 py-4 space-y-4">
            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}

            {/* Number of batches */}
            <div>
              <label
                htmlFor="mkb-batches"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                Number of batches
              </label>
              <input
                id="mkb-batches"
                aria-label="Batches"
                type="number"
                min={1}
                step={1}
                value={batches}
                onChange={(e) => setBatches(e.target.value)}
                autoFocus
                className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 ${NUM_INPUT_CLASS}`}
              />
            </div>

            {/* Preview */}
            {n > 0 && (
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 space-y-2">
                {/* Consumes */}
                {componentLines.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
                      Consumes
                    </p>
                    <ul className="space-y-1">
                      {componentLines.map((cl, i) => (
                        <li key={i} className="flex items-center justify-between text-sm">
                          <span className="text-gray-700">{cl.name}</span>
                          <span className="font-medium text-red-600">
                            -{fmtQty(cl.consume)} {cl.unit}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {/* Produces */}
                <div className="border-t border-gray-200 pt-2">
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Produces
                  </p>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">{item.name}</span>
                    <span className="font-medium text-green-600">
                      +{fmtQty(produced)} {item.unit}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="cursor-pointer rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canConfirm}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-700 focus:outline-none focus:ring-2 focus:ring-orange-500/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? (
                <>
                  <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  Producing…
                </>
              ) : (
                <>
                  <IconFlask />
                  Confirm
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ─── Main component ─────────────────────────────────────────────────────── */

export default function AllStock() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId || restaurant?._id;

  const [ingredients, setIngredients] = useState([]);
  const [preparations, setPreparations] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  /**
   * Fix 2 — frozen display order.
   * Computed ONCE per load, NOT recomputed on every stock-value change.
   * Stores ordered _id strings so rows don't jump when stock crosses a boundary.
   */
  const [displayOrder, setDisplayOrder] = useState([]);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'low' | 'out'

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);

  const [quickStockOpen, setQuickStockOpen] = useState(false);

  const [makeBatchItem, setMakeBatchItem] = useState(null);

  /* fetch unified data ───────────────────────────────────────────────────── */
  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    Promise.all([
      getUnifiedInventory(restaurantId),
      axios.get(`/restaurants/${restaurantId}/inventory/suppliers`),
      axios.get(`/restaurants/${restaurantId}/inventory/preparations?active=false`),
    ])
      .then(([unifiedRes, supRes, prepRes]) => {
        const data = unifiedRes?.data ?? {};
        const ings = Array.isArray(data.ingredients) ? data.ingredients : [];
        const preps = Array.isArray(prepRes?.data) ? prepRes.data : [];

        setIngredients(ings);
        setPreparations(preps);
        setSuppliers(Array.isArray(supRes?.data) ? supRes.data : []);

        // Fix 2: freeze display order NOW, sorted by priority, set once per load.
        const merged = [
          ...ings.map((i) => ({ ...i, type: 'ingredient' })),
          ...preps.map((p) => ({ ...p, type: 'preparation' })),
        ].sort((a, b) => stockPriority(a) - stockPriority(b));
        setDisplayOrder(merged.map((r) => r._id));
      })
      .catch(() => setError('Failed to load inventory'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  /**
   * Fix 1 — optimistic local state update after inline ± edit.
   * Updates just the one item in ingredients/preparations state.
   * NO setLoading, NO full refetch.
   */
  const patchStock = useCallback((itemId, newStock) => {
    setIngredients((prev) =>
      prev.map((i) => i._id === itemId ? { ...i, currentStock: newStock } : i)
    );
    setPreparations((prev) =>
      prev.map((p) => p._id === itemId ? { ...p, currentStock: newStock } : p)
    );
  }, []);

  /**
   * patchPrice — optimistic local state update after inline price edit.
   * Mirrors patchStock: updates only costPerUnit on the matching ingredient.
   * Preparations are not price-editable so only ingredients state is patched.
   * NO setLoading, NO full refetch.
   */
  const patchPrice = useCallback((itemId, newCost) => {
    setIngredients((prev) =>
      prev.map((i) => i._id === itemId ? { ...i, costPerUnit: newCost } : i)
    );
  }, []);

  /**
   * After a successful Make batch, reload to get the updated stock.
   * A full reload is acceptable here (production runs are infrequent).
   */
  const handleBatchSuccess = useCallback(() => {
    load();
  }, [load]);

  /**
   * Fix 2 — live lookup map: always has the latest stock values
   * but does NOT control display order (that's frozen in displayOrder).
   */
  const byId = useMemo(() => {
    const map = new Map();
    ingredients.forEach((i) => map.set(i._id, { ...i, type: 'ingredient' }));
    preparations.forEach((p) => map.set(p._id, { ...p, type: 'preparation' }));
    return map;
  }, [ingredients, preparations]);

  /**
   * Fix 2 — allRows preserves the frozen displayOrder for in-place editing,
   * but appends any newly-added items (not yet in displayOrder) at the end.
   * Filtering/search is applied on top — subsetting is fine; re-sorting is not.
   */
  const allRows = useMemo(() => {
    const orderedIds = displayOrder.filter((id) => byId.has(id));
    const knownIdSet = new Set(orderedIds);
    // Append items added since last load (e.g. via quick-add)
    const extra = [...byId.values()].filter((r) => !knownIdSet.has(r._id));
    return [...orderedIds.map((id) => byId.get(id)), ...extra];
  }, [displayOrder, byId]);

  /* filter + search ──────────────────────────────────────────────────────── */
  const visibleRows = useMemo(() => {
    let rows = allRows;

    // Status filter — subsetting only, never re-sorting
    if (filter === 'low') {
      rows = rows.filter((r) => stockStatus(r) === 'low');
    } else if (filter === 'out') {
      rows = rows.filter((r) => stockStatus(r) === 'out');
    }

    // Text search
    if (search.trim()) {
      const q = search.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.name?.toLowerCase().includes(q) ||
          r.category?.toLowerCase().includes(q)
      );
    }

    return rows;
  }, [allRows, filter, search]);

  /* drawer helpers ───────────────────────────────────────────────────────── */
  const openAdd = () => {
    setEditingItem(null);
    setDrawerOpen(true);
  };

  const openEdit = (item) => {
    setEditingItem(item);
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingItem(null);
  };

  const handleDelete = (item) => {
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    axios
      .delete(`/restaurants/${restaurantId}/inventory/ingredients/${item._id}`)
      .then(() => load())
      .catch(() => {});
  };

  /* restock count for header ───────────────────────────────────────────────
   * OUT + LOW ingredients — the same set the Restock page lists and the
   * Restock tile counts (BUG-014). It used to count only below-par items, so
   * an item out of stock with no par set never showed up here.
   */
  const lowCount = useMemo(
    () => ingredients.filter((i) => stockStatus(i) !== null).length,
    [ingredients]
  );

  /* ─── render ──────────────────────────────────────────────────────────── */
  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* Back + header */}
      <div className="mb-4 flex items-center gap-2">
        <button
          type="button"
          aria-label="Back to inventory"
          onClick={() => navigate('/inventory')}
          className="cursor-pointer rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
        >
          <IconArrowLeft />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-semibold text-gray-900">All stock</h1>
          <p className="text-sm text-gray-500">
            {ingredients.length} ingredients
            {preparations.length > 0 && ` + ${preparations.length} preparations`}
            {lowCount > 0 && (
              <span className="ml-1 text-amber-600 font-medium">
                · {lowCount} to restock
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setQuickStockOpen(true)}
          aria-label="Add stock"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 text-sm font-medium text-orange-700 transition hover:bg-orange-100 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
        >
          <IconPackage />
          Add stock
        </button>
        <Button
          onClick={openAdd}
          className="shrink-0 bg-orange-600 hover:bg-orange-700 focus:ring-orange-500 gap-1"
          aria-label="Add item"
        >
          <IconPlus />
          Add item
        </Button>
      </div>

      {/* Error */}
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

      {/* Search + filter */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        {/* Search */}
        <div className="relative flex-1">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
            <IconSearch />
          </span>
          <input
            type="search"
            placeholder="Search by name or category..."
            aria-label="Search ingredients"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm text-gray-900 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
          />
        </div>
        {/* Filter chips */}
        <div className="flex gap-2" role="group" aria-label="Filter stock by status">
          <FilterChip label="All" active={filter === 'all'} onClick={() => setFilter('all')} />
          <FilterChip label="Low" active={filter === 'low'} onClick={() => setFilter('low')} />
          <FilterChip label="Out" active={filter === 'out'} onClick={() => setFilter('out')} />
        </div>
      </div>

      {/* List */}
      {loading ? (
        <Skeleton className="h-64" />
      ) : (
        <Card padding="none">
          {visibleRows.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-gray-400">
              {filter !== 'all' || search
                ? 'No items match the current filter.'
                : 'No ingredients or preparations yet. Add your first item above.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-left">
                    <th className="px-4 py-3 font-medium text-gray-600">Item</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Category</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Stock</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Price</th>
                    <th className="px-4 py-3 font-medium text-gray-600 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((item) => {
                    const isPrep = item.type === 'preparation';
                    return (
                      <tr
                        key={item._id}
                        data-item-id={item._id}
                        role="row"
                        className="border-b border-gray-100 last:border-0 hover:bg-orange-50/30 transition-colors"
                      >
                        {/* Name + badges */}
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-gray-900">{item.name}</span>
                            {/* MADE tag for preparations — orange-tint */}
                            {isPrep && (
                              <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-700 ring-1 ring-orange-200">
                                MADE
                              </span>
                            )}
                            <StockStatusBadge item={item} />
                          </div>
                        </td>

                        {/* Category */}
                        <td className="px-4 py-3">
                          <Badge variant="neutral" className="text-xs">
                            {item.category || 'Other'}
                          </Badge>
                        </td>

                        {/* Stock stepper — read-only for preparations */}
                        <td className="px-4 py-3">
                          {isPrep ? (
                            <span className="text-sm text-gray-600">
                              {fmtQty(item.currentStock)} {item.unit}
                            </span>
                          ) : (
                            <StockCell
                              item={item}
                              restaurantId={restaurantId}
                              onStockChange={patchStock}
                              onLoadFallback={load}
                            />
                          )}
                        </td>

                        {/* Price column — inline editable for ingredients, read-only for preparations */}
                        <td className="px-4 py-3 text-sm text-gray-600">
                          {isPrep ? (
                            <span className="text-gray-400">—</span>
                          ) : (
                            <PriceCell
                              item={item}
                              restaurantId={restaurantId}
                              onPriceChange={patchPrice}
                            />
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {isPrep ? (
                              /* Preparations are read-only here; route to Recipes & mixes */
                              <button
                                type="button"
                                onClick={() => navigate('/inventory/recipes')}
                                className="cursor-pointer rounded-md px-2 py-1 text-xs text-orange-600 hover:bg-orange-50 hover:text-orange-700 transition-colors"
                                title="Edit in Recipes & mixes"
                              >
                                Edit recipe
                              </button>
                            ) : (
                              <>
                                {/* Make batch button for Made ingredients */}
                                {item.kind === 'made' && item.productionRecipe && (
                                  <button
                                    type="button"
                                    aria-label={`Make batch of ${item.name}`}
                                    onClick={() => setMakeBatchItem(item)}
                                    className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-2 py-1 text-xs font-medium text-orange-700 hover:bg-orange-100 transition-colors"
                                  >
                                    <IconFlask />
                                    Make batch
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Edit ${item.name}`}
                                  onClick={() => openEdit(item)}
                                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 hover:text-gray-800 transition-colors"
                                >
                                  <IconPencil />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${item.name}`}
                                  onClick={() => handleDelete(item)}
                                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-xs text-red-500 hover:bg-red-50 hover:text-red-700 transition-colors"
                                >
                                  <IconTrash />
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Add/edit ingredient drawer */}
      <IngredientDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        restaurantId={restaurantId}
        editingItem={editingItem}
        suppliers={suppliers}
        onSaved={load}
        knownUnits={[...new Set(ingredients.map((i) => i.unit).filter(Boolean))]}
        allIngredients={ingredients}
      />

      {/* Make batch modal */}
      <MakeBatchModal
        open={!!makeBatchItem}
        onClose={() => setMakeBatchItem(null)}
        restaurantId={restaurantId}
        item={makeBatchItem}
        allIngredients={ingredients}
        onSuccess={handleBatchSuccess}
      />

      {/* Quick Add Stock drawer */}
      <QuickAddStockDrawer
        open={quickStockOpen}
        onClose={() => setQuickStockOpen(false)}
        restaurantId={restaurantId}
        ingredients={ingredients}
        onSaved={load}
      />
    </div>
  );
}
