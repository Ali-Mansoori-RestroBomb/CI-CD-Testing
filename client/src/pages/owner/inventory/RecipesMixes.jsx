/**
 * RecipesMixes — Recipes + Mixes (preparations) screen — Task 6
 *
 * Design: orange primary #ea580c (primary-* tokens), orange-tint accents,
 * gray neutrals, inline SVG icons, no emoji. Two stacked sections:
 *   • Recipes — dish cards with cost / margin % / yield + BOM ingredient list,
 *     add / edit slide-in drawer.
 *   • Mixes (preparations) — prep cards with calculated cost / yield,
 *     add / edit drawer + deactivate.
 *
 * New in Task 6:
 *   • Unit toggle per ingredient line — `entryUnitOptions(ing.unit)` select, defaults
 *     to `subUnitFor(ing.unit)` for new rows; saved `line.unit` for existing.
 *   • Per-variant amounts expander — one qty input per priceVariant; only shown when
 *     the linked menu item has priceVariants. Included in payload only when set.
 *   • "Draws from stock" picker — direct-deduct ingredient + qty-per-sale + unit,
 *     saved as MenuItem.stockLink via PATCH /menu/items/:id.
 *   • Card BOM shows "quantity unit" as entered (e.g. "22 g", "6 piece").
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import axios from '../../../api/axiosInstance.js';
import { subUnitFor, entryUnitOptions } from '../../../utils/unitConvert.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';

/* ─── Constants ──────────────────────────────────────────────────────────── */

/** Hide native number spinners while keeping type="number" for parsing / mobile kbd. */
const NUM_INPUT_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none ' +
  '[&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

/* ─── Inline SVG icons (no emoji, no external lib) ──────────────────────── */

function IconChevronLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function IconChevronDown({ className = 'h-4 w-4' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={className} aria-hidden>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function IconBook() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-5 w-5" aria-hidden>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
  );
}

function IconBeaker() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-5 w-5" aria-hidden>
      <path d="M9 3h6v8l3.87 6.46A2 2 0 0 1 17.14 21H6.86a2 2 0 0 1-1.73-2.54L9 11V3z" />
      <line x1="6" y1="9" x2="18" y2="9" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-3.5 w-3.5" aria-hidden>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-3.5 w-3.5" aria-hidden>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function IconX() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function IconLink() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/* ─── Shared slide-in form drawer ─────────────────────────────────────────── */

function FormDrawer({ open, onClose, title, subtitle, children }) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30" aria-hidden onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rm-drawer-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 py-3">
          <div className="min-w-0 pr-2">
            <h2 id="rm-drawer-title" className="text-base font-semibold text-gray-900">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Close"
            className="shrink-0 rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
            onClick={onClose}
          >
            <IconX />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </>
  );
}

/* ─── Margin badge ────────────────────────────────────────────────────────── */

function MarginBadge({ margin }) {
  if (margin == null) return null;
  let cls;
  if (margin >= 50) cls = 'text-green-700 bg-green-50 border-green-200';
  else if (margin >= 20) cls = 'text-amber-700 bg-amber-50 border-amber-200';
  else cls = 'text-red-700 bg-red-50 border-red-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${cls}`}>
      {Math.round(margin)}% margin
    </span>
  );
}

/* ─── Section header ──────────────────────────────────────────────────────── */

function SectionHeader({ icon, title, count, action }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
          {icon}
        </span>
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        {count != null && (
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
            {count}
          </span>
        )}
      </div>
      {action}
    </div>
  );
}

/* ─── Empty state ─────────────────────────────────────────────────────────── */

function EmptyCard({ message }) {
  return (
    <div className="col-span-full rounded-xl border border-dashed border-gray-200 py-10 text-center text-sm text-gray-400">
      {message}
    </div>
  );
}

/* ─── Collapsible section row ─────────────────────────────────────────────── */

function CollapsibleRow({ label, open, onToggle, children, icon }) {
  return (
    <div className="rounded-lg border border-gray-200">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium text-gray-700 transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500 rounded-lg"
      >
        <span className="flex items-center gap-1.5">
          {icon}
          {label}
        </span>
        <IconChevronDown
          className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <div className="border-t border-gray-100 px-3 py-3">{children}</div>}
    </div>
  );
}

/* ─── Ingredient row (shared render) ─────────────────────────────────────── */

/**
 * Renders one ingredient row: [ingredient-select] [qty-input] [unit-select?] [remove-btn]
 * Unit select only appears once an ingredient is chosen (so it doesn't disrupt
 * existing tests that rely on combobox ordering before ingredient selection).
 *
 * When the parent recipe's menu item has priceVariants, per-variant qty inputs appear
 * below the row (one per variant). These are stored as `row.variantQuantities` —
 * an array of `{ variantKey, variantLabel, quantity }` matching the Recipe schema.
 */
function IngRow({ row, idx, ingredients, onUpdate, onRemove, ingSelectClass, priceVariants = [], onUpdateVariantQty }) {
  const selectedIng = ingredients.find((i) => i._id === row.ingredientId);
  const unitOpts = selectedIng ? entryUnitOptions(selectedIng.unit) : [];
  // Effective unit: use saved unit; for legacy lines (no stored unit) fall back to
  // the ingredient's base unit (NOT the sub-unit) to avoid display-vs-magnitude mismatch.
  // New rows always have row.unit pre-set to the sub-unit by updateIngRow.
  const effectiveUnit = row.unit || (selectedIng?.unit || (unitOpts[0] ?? ''));

  const getVariantQty = (variantKey) => {
    const found = (row.variantQuantities || []).find((vq) => vq.variantKey === variantKey);
    return found ? String(found.quantity ?? '') : '';
  };

  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Ingredient select */}
        <select
          value={row.ingredientId}
          onChange={(e) => onUpdate(idx, 'ingredientId', e.target.value)}
          className={ingSelectClass}
        >
          <option value="">Select ingredient...</option>
          {ingredients.map((ing) => {
            const tag = ing.kind === 'made'
              ? ' [MADE]'
              : ing.isPackaging
                ? ' [PACK]'
                : '';
            return (
              <option key={ing._id} value={ing._id}>
                {ing.name}{tag} ({ing.unit})
              </option>
            );
          })}
        </select>

        {/* Qty input */}
        <Input
          type="number"
          min={0}
          step="any"
          value={row.quantity}
          onChange={(e) => onUpdate(idx, 'quantity', e.target.value)}
          placeholder="Qty"
          className={`w-20 tabular-nums ${NUM_INPUT_CLASS}`}
        />

        {/* Unit select — only after ingredient chosen */}
        {selectedIng && unitOpts.length > 0 && (
          <select
            aria-label="Entry unit"
            value={effectiveUnit}
            onChange={(e) => onUpdate(idx, 'unit', e.target.value)}
            className="w-16 rounded-lg border border-gray-300 px-2 py-2 text-sm tabular-nums transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          >
            {unitOpts.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        )}

        {/* Remove */}
        <button
          type="button"
          aria-label="Remove ingredient row"
          onClick={() => onRemove(idx)}
          className="rounded p-1 text-red-500 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-400"
        >
          <IconX />
        </button>
      </div>

      {/* Per-variant quantities — only shown when menu item has priceVariants */}
      {priceVariants.length > 0 && (
        <div className="ml-2 mt-1 space-y-1 border-l-2 border-gray-100 pl-3">
          <span className="text-xs text-gray-400">Qty per variant (blank = use base)</span>
          {priceVariants.map((v) => {
            const vKey = v.key ?? v.label;
            const vLabel = v.label;
            return (
              <div key={vKey} className="flex items-center gap-2">
                <span className="w-14 shrink-0 truncate text-xs text-gray-500">{vLabel}</span>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  aria-label={`Qty for ${vLabel} (row ${idx})`}
                  value={getVariantQty(vKey)}
                  onChange={(e) => onUpdateVariantQty?.(idx, vKey, vLabel, e.target.value)}
                  placeholder="Base"
                  className={`w-20 tabular-nums ${NUM_INPUT_CLASS}`}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── RECIPES section ─────────────────────────────────────────────────────── */

const BLANK_STOCK_LINK = { ingredientId: '', quantityPerSale: '', unit: '' };

const BLANK_RECIPE_FORM = {
  menuItemId: '',
  yield: '1',
  sauceBlendNote: '',
  ingredients: [],
  // variantQuantities are now stored per ingredient line as row.variantQuantities[]
  // (see IngRow and updateIngRowVariantQty)
  stockLink: { ...BLANK_STOCK_LINK },
  showStockLink: false,
};

function RecipesSection({ restaurantId }) {
  const [recipes, setRecipes] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(BLANK_RECIPE_FORM);

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/recipes`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
      axios.get(`/restaurants/${restaurantId}/menu/items`),
    ])
      .then(([r, i, m]) => {
        setRecipes(r.data);
        setIngredients(i.data);
        setMenuItems(m.data);
      })
      .catch(() => setError('Failed to load recipes'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => {
    setForm(BLANK_RECIPE_FORM);
    setEditingId(null);
    setShowForm(false);
  };

  const openAdd = () => {
    setForm({ ...BLANK_RECIPE_FORM });
    setEditingId(null);
    setShowForm(true);
  };

  const startEdit = (r) => {
    const mid = r.menuItemId?._id ?? r.menuItemId;
    const midStr = mid ? String(mid) : '';
    const mi = menuItems.find((m) => m._id === midStr);
    const sl = mi?.stockLink;
    setForm({
      menuItemId: midStr,
      yield: String(r.yield ?? 1),
      sauceBlendNote: r.sauceBlendNote || '',
      ingredients: (r.ingredients || []).map((ri) => ({
        ingredientId: ri.ingredientId?._id
          ? String(ri.ingredientId._id)
          : String(ri.ingredientId || ''),
        quantity: String(ri.quantity ?? ''),
        unit: ri.unit || '',
        // Round-trip per-ingredient variantQuantities from the saved recipe.
        variantQuantities: (ri.variantQuantities || []).map((vq) => ({
          variantKey: vq.variantKey,
          variantLabel: vq.variantLabel,
          quantity: String(vq.quantity ?? ''),
        })),
      })),
      stockLink: sl
        ? {
            ingredientId: String(sl.ingredientId || ''),
            quantityPerSale: String(sl.quantityPerSale || ''),
            unit: sl.unit || '',
          }
        : { ...BLANK_STOCK_LINK },
      showStockLink: !!(sl?.ingredientId),
    });
    setEditingId(r._id);
    setShowForm(true);
  };

  const addIngRow = () =>
    setForm((p) => ({
      ...p,
      ingredients: [...p.ingredients, { ingredientId: '', quantity: '', unit: '', variantQuantities: [] }],
    }));

  const updateIngRow = (idx, field, val) =>
    setForm((p) => {
      const updated = [...p.ingredients];
      const row = { ...updated[idx], [field]: val };
      // Auto-set unit to sub-unit when ingredient is first selected on a fresh row.
      if (field === 'ingredientId' && val && !updated[idx].unit) {
        const ing = ingredients.find((i) => i._id === val);
        if (ing) row.unit = subUnitFor(ing.unit);
      }
      updated[idx] = row;
      return { ...p, ingredients: updated };
    });

  const removeIngRow = (idx) =>
    setForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }));

  /**
   * Update one per-variant quantity for a specific ingredient row.
   * Stored per ingredient line as `[{ variantKey, variantLabel, quantity }]`
   * matching the Recipe.ingredients[].variantQuantities schema.
   */
  const updateIngRowVariantQty = (rowIdx, variantKey, variantLabel, qty) =>
    setForm((p) => {
      const updated = [...p.ingredients];
      const row = { ...updated[rowIdx] };
      const vqs = [...(row.variantQuantities || [])];
      const existing = vqs.findIndex((vq) => vq.variantKey === variantKey);
      if (existing >= 0) {
        vqs[existing] = { ...vqs[existing], quantity: qty };
      } else {
        vqs.push({ variantKey, variantLabel, quantity: qty });
      }
      row.variantQuantities = vqs;
      updated[rowIdx] = row;
      return { ...p, ingredients: updated };
    });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const ingredientsPayload = form.ingredients
      .filter((i) => i.ingredientId && i.quantity)
      .map((i) => {
        // Per-ingredient variantQuantities: include only lines with a non-empty quantity.
        const vqs = (i.variantQuantities || [])
          .filter((vq) => vq.quantity !== '' && vq.quantity != null)
          .map((vq) => ({
            variantKey: vq.variantKey,
            variantLabel: vq.variantLabel,
            quantity: Number(vq.quantity),
          }));
        return {
          ingredientId: i.ingredientId,
          quantity: Number(i.quantity) || 0,
          ...(i.unit ? { unit: i.unit } : {}),
          ...(vqs.length > 0 ? { variantQuantities: vqs } : {}),
        };
      });

    const noteVal = form.sauceBlendNote.trim();

    const recipeBody = {
      ...(editingId ? {} : { menuItemId: form.menuItemId }),
      yield: Number(form.yield) || 1,
      ingredients: ingredientsPayload,
      sauceBlendNote: noteVal,
    };

    try {
      if (editingId) {
        await axios.put(
          `/restaurants/${restaurantId}/inventory/recipes/${editingId}`,
          recipeBody
        );
      } else {
        await axios.post(
          `/restaurants/${restaurantId}/inventory/recipes`,
          recipeBody
        );
      }

      // Optional stock-link: PATCH menu item if configured
      const menuItemIdToLink = editingId
        ? (() => {
            const rec = recipes.find((x) => x._id === editingId);
            return rec?.menuItemId?._id ?? rec?.menuItemId ?? null;
          })()
        : form.menuItemId;

      if (
        form.stockLink.ingredientId &&
        form.stockLink.quantityPerSale &&
        menuItemIdToLink
      ) {
        await axios.patch(
          `/restaurants/${restaurantId}/menu/items/${menuItemIdToLink}`,
          {
            stockLink: {
              ingredientId: form.stockLink.ingredientId,
              quantityPerSale: Number(form.stockLink.quantityPerSale),
              ...(form.stockLink.unit ? { unit: form.stockLink.unit } : {}),
            },
          }
        );
      }

      resetForm();
      fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Save failed');
    }
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this recipe card?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/recipes/${id}`).then(fetchAll);
  };

  const editingMenuName =
    editingId && recipes.find((x) => x._id === editingId)?.menuItemId?.name;

  // Derived: selected menu item (used to pass priceVariants down to each IngRow)
  const selectedMenuItem = menuItems.find((m) => m._id === form.menuItemId);

  if (loading) return <Skeleton className="h-40" />;

  const ING_SELECT_CLASS =
    'min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}

      <SectionHeader
        icon={<IconBook />}
        title="Recipes"
        count={recipes.length}
        action={
          <Button
            size="sm"
            onClick={() => (showForm && !editingId ? resetForm() : openAdd())}
          >
            <IconPlus />
            Add Recipe
          </Button>
        }
      />

      <FormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Edit: ${editingMenuName || 'Recipe'}` : 'Add recipe'}
        subtitle={
          editingId
            ? 'Adjust yield and ingredient lines, then update.'
            : 'Link a menu item to its ingredient bill of materials.'
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Menu item */}
          <div>
            <label
              htmlFor="rm-recipe-menu-item"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Menu Item *
            </label>
            <select
              id="rm-recipe-menu-item"
              aria-label="Menu Item"
              value={form.menuItemId}
              onChange={(e) => setForm((p) => ({ ...p, menuItemId: e.target.value }))}
              disabled={!!editingId}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:cursor-not-allowed disabled:bg-gray-100"
              required={!editingId}
            >
              <option value="">Select menu item...</option>
              {menuItems.map((m) => (
                <option key={m._id} value={m._id}>
                  {m.name} ({m.category})
                </option>
              ))}
            </select>
          </div>

          {/* Yield */}
          <div>
            <label
              htmlFor="rm-recipe-yield"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Yield (portions)
            </label>
            <Input
              id="rm-recipe-yield"
              aria-label="Yield"
              type="number"
              min={0.01}
              step="any"
              className={`tabular-nums ${NUM_INPUT_CLASS}`}
              value={form.yield}
              onChange={(e) => setForm((p) => ({ ...p, yield: e.target.value }))}
            />
          </div>

          {/* Ingredient rows */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-gray-700">Ingredients</span>
              <Button variant="secondary" size="sm" type="button" onClick={addIngRow}>
                + Add Row
              </Button>
            </div>
            <p className="mb-2 text-xs text-gray-400">
              Includes raw, made sauces [MADE], and packaging [PACK]. Enter qty in
              the unit shown (g / ml / piece); amounts are converted on save.
            </p>
            {form.ingredients.length === 0 && (
              <p className="text-sm text-gray-400">
                No ingredients added. Click &quot;+ Add Row&quot;.
              </p>
            )}
            {form.ingredients.map((row, idx) => (
              <IngRow
                key={idx}
                row={row}
                idx={idx}
                ingredients={ingredients}
                onUpdate={updateIngRow}
                onRemove={removeIngRow}
                ingSelectClass={ING_SELECT_CLASS}
                priceVariants={selectedMenuItem?.priceVariants || []}
                onUpdateVariantQty={updateIngRowVariantQty}
              />
            ))}
          </div>

          {/* ── Draws from stock (direct-deduct for beverages / pc items) ── */}
          <CollapsibleRow
            label="Draws from stock"
            open={form.showStockLink}
            onToggle={() => setForm((p) => ({ ...p, showStockLink: !p.showStockLink }))}
            icon={<IconLink />}
          >
            <p className="mb-2 text-xs text-gray-400">
              For beverages and piece items: deduct a stock ingredient directly per
              sale (no recipe BOM needed). Leave blank to skip.
            </p>
            <div className="space-y-2">
              <select
                aria-label="Stock link ingredient"
                value={form.stockLink.ingredientId}
                onChange={(e) => {
                  const val = e.target.value;
                  const ing = ingredients.find((i) => i._id === val);
                  setForm((p) => ({
                    ...p,
                    stockLink: {
                      ...p.stockLink,
                      ingredientId: val,
                      unit: ing ? subUnitFor(ing.unit) : p.stockLink.unit,
                    },
                  }));
                }}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              >
                <option value="">Select ingredient...</option>
                {ingredients.map((ing) => (
                  <option key={ing._id} value={ing._id}>
                    {ing.name} ({ing.unit})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  step="any"
                  aria-label="Qty per sale"
                  value={form.stockLink.quantityPerSale}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      stockLink: { ...p.stockLink, quantityPerSale: e.target.value },
                    }))
                  }
                  placeholder="Qty"
                  className={`w-24 tabular-nums ${NUM_INPUT_CLASS}`}
                />
                {form.stockLink.ingredientId && (
                  <select
                    aria-label="Stock link unit"
                    value={
                      form.stockLink.unit ||
                      (ingredients.find((i) => i._id === form.stockLink.ingredientId)?.unit ?? '')
                    }
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        stockLink: { ...p.stockLink, unit: e.target.value },
                      }))
                    }
                    className="w-20 rounded-lg border border-gray-300 px-2 py-2 text-sm tabular-nums transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                  >
                    {(() => {
                      const ing = ingredients.find(
                        (i) => i._id === form.stockLink.ingredientId
                      );
                      return ing
                        ? entryUnitOptions(ing.unit).map((u) => (
                            <option key={u} value={u}>{u}</option>
                          ))
                        : null;
                    })()}
                  </select>
                )}
              </div>
            </div>
          </CollapsibleRow>

          {/* Sauce blend notes */}
          <div>
            <label
              htmlFor="rm-recipe-sauce-blend"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Sauce blend (notes)
            </label>
            <textarea
              id="rm-recipe-sauce-blend"
              aria-label="Sauce blend notes"
              value={form.sauceBlendNote}
              onChange={(e) => setForm((p) => ({ ...p, sauceBlendNote: e.target.value }))}
              placeholder="e.g. 3 in-house : 2 chilli-garlic : 1 bbq"
              rows={2}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 resize-none"
            />
            <p className="mt-0.5 text-xs text-gray-400">
              Documentation only — never deducted from stock.
            </p>
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" type="button" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit">
              {editingId ? 'Update Recipe' : 'Save Recipe'}
            </Button>
          </div>
        </form>
      </FormDrawer>

      {/* Recipe cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {recipes.map((r) => {
          const cost = r.calculatedCost || 0;
          const price = r.menuItemId?.price;
          const margin = price ? ((price - cost) / price) * 100 : null;
          const isEditing = r._id === editingId;

          return (
            <Card
              key={r._id}
              className={`relative transition-shadow ${isEditing ? 'ring-2 ring-primary-500 ring-offset-2' : ''}`}
            >
              {/* Card header */}
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-gray-900">
                    {r.menuItemId?.name || 'Unknown item'}
                  </h3>
                  <p className="text-xs text-gray-500">{r.menuItemId?.category}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    aria-label={`Edit ${r.menuItemId?.name || 'recipe'}`}
                    onClick={() => startEdit(r)}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-600 transition hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    <IconEdit />
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${r.menuItemId?.name || 'recipe'}`}
                    onClick={() => handleDelete(r._id)}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-400"
                  >
                    <IconTrash />
                    Delete
                  </button>
                </div>
              </div>

              {/* Cost + margin */}
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="tabular-nums text-sm font-semibold text-gray-800">
                  ₹{cost.toFixed(2)}
                  <span className="ml-1 text-xs font-normal text-gray-500">cost</span>
                </span>
                <MarginBadge margin={margin} />
              </div>

              {/* Yield */}
              <p className="mb-2 text-xs text-gray-500">
                <span className="font-medium text-gray-700">Yield:</span>{' '}
                {r.yield} portion{r.yield !== 1 ? 's' : ''}
              </p>

              {/* BOM — shows "quantity unit" as entered */}
              {r.ingredients?.length > 0 && (
                <ul className="mt-1 space-y-0.5 border-t border-gray-100 pt-2 text-xs text-gray-500">
                  {r.ingredients.map((ri, idx) => (
                    <li key={idx} className="flex items-baseline gap-1">
                      <span className="h-1 w-1 shrink-0 rounded-full bg-gray-300 mt-1" />
                      <span>
                        {ri.ingredientId?.name || '?'}:{' '}
                        <span className="tabular-nums font-medium text-gray-700">
                          {ri.quantity} {ri.unit || ri.ingredientId?.unit || ''}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Sauce blend note — display only */}
              {r.sauceBlendNote && (
                <div className="mt-2 rounded-md border border-primary-100 bg-primary-50 px-2.5 py-1.5">
                  <p className="text-xs font-medium text-primary-700 mb-0.5">Sauce blend</p>
                  <p className="text-xs text-primary-600">{r.sauceBlendNote}</p>
                </div>
              )}
            </Card>
          );
        })}

        {recipes.length === 0 && (
          <EmptyCard message="No recipes yet. Add a recipe to enable automatic cost tracking." />
        )}
      </div>
    </div>
  );
}

/* ─── MIXES (preparations) section ───────────────────────────────────────── */

function MixesSection({ restaurantId }) {
  const [list, setList] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: '',
    category: '',
    price: '0',
    yield: '1',
    ingredients: [],
  });

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/preparations?active=false`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
    ])
      .then(([p, i]) => {
        setList(p.data);
        setIngredients(i.data);
      })
      .catch(() => setError('Failed to load mixes'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => {
    setForm({ name: '', category: '', price: '0', yield: '1', ingredients: [] });
    setEditingId(null);
    setShowForm(false);
  };

  const openAdd = () => {
    setForm({ name: '', category: '', price: '0', yield: '1', ingredients: [] });
    setEditingId(null);
    setShowForm(true);
  };

  const startEdit = (p) => {
    setForm({
      name: p.name || '',
      category: p.category || '',
      price: String(p.price ?? 0),
      yield: String(p.yield ?? 1),
      ingredients: (p.ingredients || []).map((ri) => ({
        ingredientId: ri.ingredientId?._id
          ? String(ri.ingredientId._id)
          : String(ri.ingredientId || ''),
        quantity: String(ri.quantity ?? ''),
        unit: ri.unit || '',
      })),
    });
    setEditingId(p._id);
    setShowForm(true);
  };

  const addIngRow = () =>
    setForm((p) => ({
      ...p,
      ingredients: [...p.ingredients, { ingredientId: '', quantity: '', unit: '' }],
    }));

  const updateIngRow = (idx, field, val) =>
    setForm((p) => {
      const updated = [...p.ingredients];
      const row = { ...updated[idx], [field]: val };
      if (field === 'ingredientId' && val && !updated[idx].unit) {
        const ing = ingredients.find((i) => i._id === val);
        if (ing) row.unit = subUnitFor(ing.unit);
      }
      updated[idx] = row;
      return { ...p, ingredients: updated };
    });

  const removeIngRow = (idx) =>
    setForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const payload = {
      name: form.name.trim(),
      category: form.category.trim() || undefined,
      price: Number(form.price) || 0,
      yield: Number(form.yield) || 1,
      ingredients: form.ingredients
        .filter((i) => i.ingredientId && i.quantity)
        .map((i) => ({
          ingredientId: i.ingredientId,
          quantity: Number(i.quantity) || 0,
          ...(i.unit ? { unit: i.unit } : {}),
        })),
    };

    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/preparations/${editingId}`, payload)
      : axios.post(`/restaurants/${restaurantId}/inventory/preparations`, payload);

    req
      .then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const handleDeactivate = (id, name) => {
    if (!confirm(`Deactivate "${name}"? It will no longer deduct stock or appear in menu picks.`))
      return;
    axios.delete(`/restaurants/${restaurantId}/inventory/preparations/${id}`).then(fetchAll);
  };

  if (loading) return <Skeleton className="h-40" />;

  const ING_SELECT_CLASS =
    'min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}

      <SectionHeader
        icon={<IconBeaker />}
        title="Mixes"
        count={list.length}
        action={
          <Button
            size="sm"
            onClick={() => (showForm && !editingId ? resetForm() : openAdd())}
          >
            <IconPlus />
            Add Mix
          </Button>
        }
      />

      <p className="text-sm text-gray-500">
        Mixes are add-ons (chutneys, sauces, batters) with an optional customer
        price. Link them to menu modifier options in Menu Manager; ingredients
        deduct when customers order.
      </p>

      <FormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Edit: ${form.name || 'Mix'}` : 'Add mix'}
        subtitle={
          editingId
            ? 'Update pricing, yield, or ingredient lines.'
            : 'Create a mix add-on (chutney, sauce, batter, etc.).'
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Name */}
          <div>
            <label htmlFor="rm-mix-name" className="mb-1 block text-sm font-medium text-gray-700">
              Name *
            </label>
            <Input
              id="rm-mix-name"
              aria-label="Name"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              required
              placeholder="e.g. Green chutney"
            />
          </div>

          {/* Category */}
          <div>
            <label
              htmlFor="rm-mix-category"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Category
            </label>
            <Input
              id="rm-mix-category"
              aria-label="Category"
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              placeholder="Chutney, Sauce, Batter..."
            />
          </div>

          {/* Price */}
          <div>
            <label
              htmlFor="rm-mix-price"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Customer price (₹)
            </label>
            <Input
              id="rm-mix-price"
              aria-label="Price"
              type="number"
              min={0}
              step="any"
              className={`tabular-nums ${NUM_INPUT_CLASS}`}
              value={form.price}
              onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
            />
            <p className="mt-0.5 text-xs text-gray-500">0 = complimentary</p>
          </div>

          {/* Yield */}
          <div>
            <label
              htmlFor="rm-mix-yield"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Yield (portions)
            </label>
            <Input
              id="rm-mix-yield"
              aria-label="Yield"
              type="number"
              min={0.01}
              step="any"
              className={`tabular-nums ${NUM_INPUT_CLASS}`}
              value={form.yield}
              onChange={(e) => setForm((p) => ({ ...p, yield: e.target.value }))}
            />
          </div>

          {/* Ingredient rows with unit toggle */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-gray-700">Ingredients</span>
              <Button variant="secondary" size="sm" type="button" onClick={addIngRow}>
                + Add Row
              </Button>
            </div>
            {form.ingredients.map((row, idx) => (
              <IngRow
                key={idx}
                row={row}
                idx={idx}
                ingredients={ingredients}
                onUpdate={updateIngRow}
                onRemove={removeIngRow}
                ingSelectClass={ING_SELECT_CLASS}
              />
            ))}
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" type="button" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit">{editingId ? 'Update' : 'Create'}</Button>
          </div>
        </form>
      </FormDrawer>

      {/* Mix cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((p) => {
          const isEditing = p._id === editingId;
          return (
            <Card
              key={p._id}
              className={`transition-shadow ${!p.isActive ? 'opacity-60 ' : ''}${isEditing ? 'ring-2 ring-primary-500 ring-offset-2' : ''}`}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-gray-900">{p.name}</h3>
                  {p.category && <p className="text-xs text-gray-500">{p.category}</p>}
                </div>
                {p.isActive && (
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${p.name}`}
                      onClick={() => startEdit(p)}
                      className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-gray-600 transition hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <IconEdit />
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Deactivate ${p.name}`}
                      onClick={() => handleDeactivate(p._id, p.name)}
                      className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-400"
                    >
                      <IconTrash />
                      Deactivate
                    </button>
                  </div>
                )}
              </div>

              {/* Price + cost */}
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {Number(p.price) > 0 ? (
                  <span className="tabular-nums text-sm font-semibold text-gray-800">₹{p.price}</span>
                ) : (
                  <span className="text-sm font-semibold text-green-700">Free</span>
                )}
                <span className="tabular-nums text-xs text-gray-500">
                  Cost ₹{(p.calculatedCost || 0).toFixed(2)}
                </span>
              </div>

              <p className="text-xs text-gray-500">
                {p.ingredients?.length || 0} ingredient(s) &middot; yield {p.yield}
              </p>

              {!p.isActive && (
                <Badge variant="neutral" className="mt-2">
                  Inactive
                </Badge>
              )}
            </Card>
          );
        })}

        {list.length === 0 && (
          <EmptyCard message="No mixes yet. Add a chutney, sauce or batter to get started." />
        )}
      </div>
    </div>
  );
}

/* ─── Page root ───────────────────────────────────────────────────────────── */

export default function RecipesMixes() {
  const restaurant = useRestaurant();
  const navigate = useNavigate();
  const rid = restaurant?._id;

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* Back navigation */}
      <button
        type="button"
        onClick={() => navigate('/inventory')}
        className="mb-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
        aria-label="Back to Inventory"
      >
        <IconChevronLeft />
        Inventory
      </button>

      <PageHeader
        title="Recipes & Mixes"
        description="Bills of materials for menu dishes and prep add-ons. Costs update automatically as ingredient prices change."
      />

      <div className="space-y-10">
        <RecipesSection restaurantId={rid} />
        <hr className="border-gray-100" />
        <MixesSection restaurantId={rid} />
      </div>
    </div>
  );
}
