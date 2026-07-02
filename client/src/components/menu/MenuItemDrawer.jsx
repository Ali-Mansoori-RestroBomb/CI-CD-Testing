import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Button from '../ui/Button.jsx';
import Input from '../ui/Input.jsx';
import Alert from '../ui/Alert.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const SPICE_OPTIONS = ['none', 'mild', 'medium', 'hot'];

const VARIANT_TEMPLATES = [
  { id: 'half_full', label: 'Half / Full', variantType: 'portion', variants: [{ key: 'half', label: 'Half' }, { key: 'full', label: 'Full' }] },
  { id: 'quarter_half_full', label: 'Quarter / Half / Full', variantType: 'portion', variants: [{ key: 'quarter', label: 'Quarter' }, { key: 'half', label: 'Half' }, { key: 'full', label: 'Full' }] },
  { id: 'small_medium_large', label: 'Small / Medium / Large', variantType: 'portion', variants: [{ key: 'small', label: 'Small' }, { key: 'medium', label: 'Medium' }, { key: 'large', label: 'Large' }] },
  { id: 'single_double', label: 'Single / Double', variantType: 'portion', variants: [{ key: 'single', label: 'Single' }, { key: 'double', label: 'Double' }] },
  { id: 'hot_iced', label: 'Hot / Iced', variantType: 'serving', variants: [{ key: 'hot', label: 'Hot' }, { key: 'iced', label: 'Iced' }] },
  { id: 'by_piece', label: 'By Piece (1pc, 2pc, 4pc, 6pc)', variantType: 'piece', variants: [{ key: '1pc', label: '1pc' }, { key: '2pc', label: '2pc' }, { key: '4pc', label: '4pc' }, { key: '6pc', label: '6pc' }] },
  { id: 'handi_plate', label: 'Handi / Plate', variantType: 'serving', variants: [{ key: 'handi', label: 'Handi' }, { key: 'plate', label: 'Plate' }] },
  { id: 'plate_bowl_thali', label: 'Plate / Bowl / Thali', variantType: 'serving', variants: [{ key: 'plate', label: 'Plate' }, { key: 'bowl', label: 'Bowl' }, { key: 'thali', label: 'Thali' }] },
  { id: 'ac_non_ac', label: 'AC / Non-AC (zone pricing)', variantType: 'zone', variants: [{ key: 'ac', label: 'AC' }, { key: 'non_ac', label: 'Non-AC' }] },
  { id: 'custom', label: 'Custom', variantType: 'custom', variants: [] },
];

const CAFE_TEMPLATE_ORDER = ['small_medium_large', 'hot_iced', 'single_double', 'by_piece', 'half_full', 'quarter_half_full', 'handi_plate', 'plate_bowl_thali', 'ac_non_ac', 'custom'];

const CLOUD_KITCHEN_EXCLUDED_TEMPLATES = new Set(['ac_non_ac', 'handi_plate', 'plate_bowl_thali']);

function getOrderedTemplates(segment) {
  let templates = VARIANT_TEMPLATES;
  if (segment === 'cloud_kitchen') {
    templates = templates.filter((t) => !CLOUD_KITCHEN_EXCLUDED_TEMPLATES.has(t.id));
  } else if (segment === 'cafe') {
    templates = [...templates].sort((a, b) => {
      const ai = CAFE_TEMPLATE_ORDER.indexOf(a.id);
      const bi = CAFE_TEMPLATE_ORDER.indexOf(b.id);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
  }
  return templates;
}

const BLANK = {
  category: '',
  name: '',
  description: '',
  price: '',
  imageUrl: '',
  isVeg: true,
  isJain: false,
  isVegan: false,
  spiceLevel: 'none',
  prepTime: 10,
  sortOrder: 0,
  courseOrder: 3,
  stationName: '',
  priceVariants: [],
  variantType: '',
  ingredients: '',
  allergens: '',
  tasteProfile: '',
  unavailableReason: '',
  isTodaysSpecial: false,
  isChefSpecial: false,
  isManualBestseller: false,
  isLimitedTime: false,
  limitedUntil: '',
  modifierGroups: [],
  availableInSlots: [],
  stockTrackingEnabled: false,
  dailyStock: '',
  isCombo: false,
  comboItems: [],
};

function seedFromItem(item, mode) {
  if (!item) return { ...BLANK };
  const isEdit = mode === 'edit';
  return {
    category: item.category,
    name: isEdit ? item.name : `${item.name} (copy)`,
    description: item.description || '',
    price: item.price,
    imageUrl: item.imageUrl || '',
    isVeg: item.isVeg !== false,
    isJain: item.isJain === true,
    isVegan: item.isVegan === true,
    spiceLevel: item.spiceLevel || 'none',
    prepTime: item.prepTime ?? 10,
    sortOrder: item.sortOrder ?? 0,
    courseOrder: item.courseOrder ?? 3,
    stationName: item.stationName || '',
    priceVariants: Array.isArray(item.priceVariants) && item.priceVariants.length > 0
      ? item.priceVariants.map((v) => ({ key: v.key, label: v.label, price: v.price }))
      : [],
    variantType: item.variantType || '',
    ingredients: item.ingredients || '',
    allergens: Array.isArray(item.allergens) ? item.allergens.join(', ') : (item.allergens || ''),
    tasteProfile: item.tasteProfile || '',
    unavailableReason: isEdit ? (item.unavailableReason || '') : '',
    isTodaysSpecial: item.isTodaysSpecial === true,
    isChefSpecial: item.isChefSpecial === true,
    isManualBestseller: item.isManualBestseller === true,
    isLimitedTime: item.isLimitedTime === true,
    limitedUntil: item.limitedUntil ? (typeof item.limitedUntil === 'string' ? item.limitedUntil.slice(0, 10) : new Date(item.limitedUntil).toISOString().slice(0, 10)) : '',
    modifierGroups: Array.isArray(item.modifierGroups) && item.modifierGroups.length > 0
      ? item.modifierGroups.map((g) => ({
          id: isEdit ? (g.id || '') : (g.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
          name: g.name || '',
          required: !!g.required,
          min: g.min ?? 0,
          max: g.max ?? 1,
          options: (g.options || []).map((o) => ({
            id: isEdit ? (o.id || '') : (o.id || `opt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
            label: o.label || '',
            priceAdjust: Number(o.priceAdjust) || 0,
            preparationId: o.preparationId ? String(o.preparationId) : '',
          })),
        }))
      : [],
    availableInSlots: Array.isArray(item.availableInSlots) ? [...item.availableInSlots] : [],
    stockTrackingEnabled: item.stockTrackingEnabled === true,
    dailyStock: item.dailyStock || '',
    isCombo: item.isCombo === true,
    comboItems: Array.isArray(item.comboItems)
      ? item.comboItems.map((c) => ({
          menuItemId: c.menuItemId?._id?.toString?.() ?? c.menuItemId?.toString?.() ?? c.menuItemId,
          quantity: c.quantity || 1,
          variantId: c.variantId,
        }))
      : [],
  };
}

export default function MenuItemDrawer({ open, mode, item, restaurant, categories, items, preparations, labels, flags, onClose, onSaved }) {
  const [form, setForm] = useState(BLANK);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [showCustomization, setShowCustomization] = useState(flags.isCafeOrQsr);
  const [showVisibility, setShowVisibility] = useState(false);
  const [showKitchen, setShowKitchen] = useState(flags.isRestroLike || flags.isCloudKitchen);
  const editingId = mode === 'edit' ? item?._id : null;
  const orderedTemplates = getOrderedTemplates(restaurant?.segment);

  // Seed form each time the drawer opens.
  useEffect(() => {
    if (!open) return;
    setForm(seedFromItem(item, mode));
    setError('');
    setDirty(false);
    const openAll = mode === 'edit' || (mode === 'create' && item);
    setShowCustomization(flags.isCafeOrQsr || !!openAll);
    setShowVisibility(!!openAll);
    setShowKitchen(flags.isRestroLike || flags.isCloudKitchen || !!openAll);
  }, [open, item, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes (with dirty guard).
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchForm = (updater) => { setDirty(true); setForm(updater); };

  const requestClose = () => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    onClose();
  };

  const usePriceVariants = form.priceVariants.length > 0;
  const applyVariantTemplate = (templateId) => {
    const t = orderedTemplates.find((x) => x.id === templateId);
    if (!t) return;
    patchForm((p) => ({
      ...p,
      variantType: t.variantType,
      priceVariants: t.variants.length
        ? t.variants.map((v) => ({ key: v.key, label: v.label, price: '' }))
        : p.priceVariants.length ? p.priceVariants : [{ key: 'default', label: 'Default', price: '' }],
    }));
  };
  const addPriceVariant = () => {
    const keys = ['default', 'ac', 'non_ac'];
    let nextKey = keys.find((k) => !form.priceVariants.some((v) => v.key === k)) || `variant_${form.priceVariants.length}`;
    patchForm((p) => ({
      ...p,
      priceVariants: [...p.priceVariants, { key: nextKey, label: nextKey === 'ac' ? 'AC' : nextKey === 'non_ac' ? 'Non-AC' : nextKey, price: '' }],
    }));
  };
  const updatePriceVariant = (index, field, value) => {
    patchForm((p) => {
      const next = [...p.priceVariants];
      next[index] = { ...next[index], [field]: value };
      if (field === 'key' && !next[index].label) next[index].label = value;
      return { ...p, priceVariants: next };
    });
  };
  const removePriceVariant = (index) => {
    patchForm((p) => ({ ...p, priceVariants: p.priceVariants.filter((_, i) => i !== index) }));
  };

  const handleImageUpload = (e) => {
    const file = e.target?.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    setUploadingImage(true);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      axios
        .post('/public/upload-photo', { image: dataUrl })
        .then(({ data }) => patchForm((p) => ({ ...p, imageUrl: data.url || '' })))
        .catch(() => setError('Image upload failed'))
        .finally(() => setUploadingImage(false));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    let price = Number(form.price) || 0;
    let priceVariants = undefined;
    if (usePriceVariants && form.priceVariants.length > 0) {
      priceVariants = form.priceVariants
        .map((v) => ({ key: String(v.key).trim() || 'default', label: String(v.label).trim() || v.key, price: Number(v.price) || 0 }))
        .filter((v) => v.key && v.label);
      if (priceVariants.length > 0) price = priceVariants[0].price;
    }
    const payload = {
      ...form,
      price,
      prepTime: Number(form.prepTime) || 10,
      sortOrder: Number(form.sortOrder) || 0,
      courseOrder: Number(form.courseOrder) || 3,
      stationName: form.stationName?.trim() || undefined,
      imageUrl: form.imageUrl || undefined,
      priceVariants: priceVariants && priceVariants.length > 0 ? priceVariants : undefined,
      variantType: form.variantType && ['portion', 'zone', 'serving', 'piece', 'custom'].includes(form.variantType) ? form.variantType : undefined,
      ingredients: form.ingredients?.trim() || undefined,
      allergens: form.allergens ? form.allergens.split(',').map((a) => a.trim()).filter(Boolean) : undefined,
      tasteProfile: form.tasteProfile?.trim() || undefined,
      unavailableReason: form.unavailableReason?.trim()?.slice(0, 100) || undefined,
      isTodaysSpecial: !!form.isTodaysSpecial,
      isChefSpecial: !!form.isChefSpecial,
      isManualBestseller: !!form.isManualBestseller,
      isLimitedTime: !!form.isLimitedTime,
      limitedUntil: form.isLimitedTime && form.limitedUntil ? new Date(form.limitedUntil).toISOString() : undefined,
      modifierGroups: Array.isArray(form.modifierGroups) && form.modifierGroups.length > 0
        ? form.modifierGroups.map((g) => ({
            id: (g.id || '').trim() || `g_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: (g.name || '').trim() || 'Option',
            required: !!g.required,
            min: Math.max(0, Number(g.min) || 0),
            max: Math.max(1, Number(g.max) || 1),
            options: (g.options || []).map((o, i) => {
              const row = {
                id: (o.id || '').trim() || `opt_${i}`,
                label: (o.label || '').trim() || 'Option',
                priceAdjust: Number(o.priceAdjust) || 0,
              };
              if (o.preparationId) row.preparationId = o.preparationId;
              return row;
            }),
          }))
        : undefined,
      availableInSlots: Array.isArray(form.availableInSlots) && form.availableInSlots.length > 0 ? form.availableInSlots : undefined,
      stockTrackingEnabled: !!form.stockTrackingEnabled,
      dailyStock: form.stockTrackingEnabled ? (Number(form.dailyStock) || 0) : 0,
    };
    if (flags.canFixedCombo && form.isCombo) {
      payload.isCombo = true;
      payload.comboItems = (form.comboItems || [])
        .filter((c) => c.menuItemId)
        .map((c) => ({
          menuItemId: c.menuItemId,
          quantity: Math.max(1, Number(c.quantity) || 1),
          ...(c.variantId ? { variantId: String(c.variantId).slice(0, 80) } : {}),
        }));
      if (payload.comboItems.length === 0) {
        setError('Add at least one component item for a combo');
        return;
      }
    } else {
      payload.isCombo = false;
      payload.comboItems = undefined;
    }
    if (editingId) {
      axios
        .patch(`/restaurants/${restaurant._id}/menu/items/${editingId}`, payload)
        .then(() => { onSaved(); })
        .catch((err) => setError(err.response?.data?.error || 'Update failed'));
    } else {
      axios
        .post(`/restaurants/${restaurant._id}/menu/items`, payload)
        .then(() => { onSaved(); })
        .catch((err) => setError(err.response?.data?.error || 'Create failed'));
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/50" onClick={requestClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingId ? 'Edit menu item' : 'Add menu item'}
        className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-xl motion-safe:transition-transform"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h2 className="text-lg font-semibold text-gray-900">{editingId ? `Edit · ${form.name || 'item'}` : 'Add item'}</h2>
          <button type="button" aria-label="Close" onClick={requestClose} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {error && <Alert variant="error">{error}</Alert>}

            {/* Section 1 — Essentials */}
            <div>
              <label htmlFor="menu-item-category" className="mb-1 block text-sm font-medium text-gray-700">Category</label>
              <input
                id="menu-item-category"
                list="category-list"
              value={form.category}
              onChange={(e) => patchForm((p) => ({ ...p, category: e.target.value }))}
                placeholder={flags.isCafe ? 'Select or type e.g. Coffee, Snacks' : flags.isCloudKitchen ? 'Select or type e.g. Combos, Sides' : 'Select or type e.g. Starters'}
              required
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
              />
              <datalist id="category-list">
                {[...new Set(categories)].filter(Boolean).sort().map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <Input
              label="Name"
              value={form.name}
              onChange={(e) => patchForm((p) => ({ ...p, name: e.target.value }))}
              required
            />
            <Input
              label="Description"
              value={form.description}
              onChange={(e) => patchForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Brief description for customers and AI suggestions"
            />
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700">Pricing</label>
              <div className="flex gap-4 mb-2">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="priceMode"
                    checked={!usePriceVariants}
                    onChange={() => patchForm((p) => ({ ...p, priceVariants: [] }))}
                    className="rounded border-gray-300"
                  />
                  Single price
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="priceMode"
                    checked={usePriceVariants}
                    onChange={() => { if (!form.priceVariants.length) { addPriceVariant(); patchForm((p) => ({ ...p, variantType: p.variantType || 'custom' })); } }}
                    className="rounded border-gray-300"
                  />
                  Price variants
                </label>
              </div>
              {usePriceVariants && (
                <div className="mb-2">
                  <label className="mb-1 block text-xs font-medium text-gray-600">Variant template</label>
                  <select
                    value={orderedTemplates.find((t) => t.variants.length > 0 && t.variantType === form.variantType && t.variants.length === form.priceVariants.length && t.variants.every((tv, i) => form.priceVariants[i]?.key === tv.key))?.id || 'custom'}
                    onChange={(e) => applyVariantTemplate(e.target.value)}
                    className="w-full max-w-xs rounded border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select variant type…</option>
                    {orderedTemplates.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                </div>
              )}
              {!usePriceVariants ? (
                <Input
                  type="number"
                  step="0.01"
                  label="Price (₹)"
                  value={form.price}
                  onChange={(e) => patchForm((p) => ({ ...p, price: e.target.value }))}
                  required
                />
              ) : (
                <div className="space-y-2">
                  {form.priceVariants.map((v, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 p-2">
                      <input
                        type="text"
                        placeholder="Key (e.g. ac)"
                        value={v.key}
                        onChange={(e) => updatePriceVariant(i, 'key', e.target.value)}
                        className="w-24 rounded border border-gray-300 px-2 py-1 text-sm"
                      />
                      <input
                        type="text"
                        placeholder="Label (e.g. AC)"
                        value={v.label}
                        onChange={(e) => updatePriceVariant(i, 'label', e.target.value)}
                        className="w-24 rounded border border-gray-300 px-2 py-1 text-sm"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Price"
                        value={v.price}
                        onChange={(e) => updatePriceVariant(i, 'price', e.target.value)}
                        className="w-20 rounded border border-gray-300 px-2 py-1 text-sm"
                      />
                      <Button type="button" variant="ghost" size="sm" onClick={() => removePriceVariant(i)}>Remove</Button>
                    </div>
                  ))}
                  <Button type="button" variant="secondary" size="sm" onClick={addPriceVariant}>Add variant</Button>
                </div>
              )}
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Image</label>
              <div className="flex items-center gap-3">
                {uploadingImage ? (
                  <Skeleton className="h-20 w-20 shrink-0 rounded-lg" />
                ) : form.imageUrl ? (
                  <div className="flex items-center gap-2">
                    <img src={form.imageUrl} alt="" className="h-20 w-20 rounded-lg border border-gray-200 object-cover" />
                    <Button type="button" variant="ghost" size="sm" onClick={() => patchForm((p) => ({ ...p, imageUrl: '' }))}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <div className="h-20 w-20 shrink-0 rounded-lg border border-dashed border-gray-300 bg-surface-50 flex items-center justify-center text-xs text-gray-500">
                    No image
                  </div>
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  onChange={handleImageUpload}
                  disabled={uploadingImage}
                  className="text-sm"
                />
                {uploadingImage && <span className="text-sm text-gray-500">Uploading…</span>}
              </div>
            </div>

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isVeg}
                onChange={(e) => patchForm((p) => ({ ...p, isVeg: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Vegetarian</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isJain}
                onChange={(e) => patchForm((p) => ({ ...p, isJain: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Jain</span>
                <span className="text-xs text-gray-500">(no onion, garlic)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isVegan}
                onChange={(e) => patchForm((p) => ({ ...p, isVegan: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Vegan</span>
                <span className="text-xs text-gray-500">(no dairy, eggs)</span>
              </label>
            </div>

            {flags.canFixedCombo && (
              <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-4 space-y-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!!form.isCombo}
                    onChange={(e) =>
                      patchForm((p) => ({
                        ...p,
                        isCombo: e.target.checked,
                        comboItems: e.target.checked
                          ? p.comboItems?.length
                            ? p.comboItems
                            : [{ menuItemId: '', quantity: 1 }]
                          : [],
                      }))
                    }
                    className="rounded border-gray-300"
                  />
                  <span className="text-sm font-semibold text-gray-800">This is a fixed combo</span>
                </label>
                {form.isCombo && (
                  <>
                    <p className="text-xs text-gray-600">
                      Set the combo price above. Pick component items below; savings vs à la carte are calculated when you save.
                    </p>
                    {(form.comboItems || []).map((row, idx) => (
                      <div key={idx} className="flex flex-wrap items-end gap-2">
                        <select
                          className="min-w-[200px] flex-1 rounded border border-gray-300 px-2 py-2 text-sm"
                          value={row.menuItemId || ''}
                          onChange={(e) => {
                            const v = e.target.value;
                            patchForm((p) => ({
                              ...p,
                              comboItems: (p.comboItems || []).map((c, i) => (i === idx ? { ...c, menuItemId: v } : c)),
                            }));
                          }}
                        >
                          <option value="">Select component…</option>
                          {items
                            .filter(
                              (it) =>
                                String(it._id) !== String(editingId || '') &&
                                it.isAvailable !== false &&
                                !it.isCombo
                            )
                            .map((it) => (
                              <option key={it._id} value={it._id}>
                                {it.name} — ₹{it.price}
                              </option>
                            ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          className="w-16 rounded border border-gray-300 px-2 py-2 text-sm"
                          value={row.quantity || 1}
                          onChange={(e) =>
                            patchForm((p) => ({
                              ...p,
                              comboItems: (p.comboItems || []).map((c, i) =>
                                i === idx ? { ...c, quantity: Math.max(1, Number(e.target.value) || 1) } : c
                              ),
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="text-xs text-red-600 hover:underline"
                          onClick={() =>
                            patchForm((p) => ({
                              ...p,
                              comboItems: (p.comboItems || []).filter((_, i) => i !== idx),
                            }))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        patchForm((p) => ({
                          ...p,
                          comboItems: [...(p.comboItems || []), { menuItemId: '', quantity: 1 }],
                        }))
                      }
                    >
                      + Add component
                    </Button>
                    {editingId &&
                      (() => {
                        const cur = items.find((i) => String(i._id) === String(editingId));
                        return cur?.comboSavings > 0 ? (
                          <p className="text-sm font-medium text-green-700">Save ₹{cur.comboSavings} vs buying items separately</p>
                        ) : null;
                      })()}
                  </>
                )}
              </div>
            )}

            {/* Section 2 — Customization */}
            <div className="border-t border-gray-200 pt-4">
              <button
                type="button"
                onClick={() => setShowCustomization((v) => !v)}
                className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-800"
              >
                <svg className={`h-4 w-4 transition-transform ${showCustomization ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
                Variants, modifiers, spice
              </button>
            </div>
            {showCustomization && (
              <div className="space-y-4 rounded-lg border border-gray-100 bg-surface-50/50 p-4">
            <div>
                  <h4 className="mb-2 text-sm font-medium text-gray-700">Modifier groups (e.g. Milk, Syrup)</h4>
                  <p className="mb-2 text-xs text-gray-500">
                    Customers can add options like Oat milk +₹40 or Vanilla syrup +₹30 per item.
                    {flags.canInventory && ' Link a preparation (Inventory → Preparations) to deduct ingredients when ordered.'}
                  </p>
                  {(form.modifierGroups || []).map((grp, gi) => (
                    <div key={gi} className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="Group name (e.g. Milk)"
                          value={grp.name || ''}
                          onChange={(e) =>
                            patchForm((p) => ({
                              ...p,
                              modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                i === gi ? { ...g, name: e.target.value, id: g.id || e.target.value.toLowerCase().replace(/\s+/g, '_').slice(0, 30) } : g
                              ),
                            }))
                          }
                          className="flex-1 min-w-[120px] rounded border border-gray-300 px-2 py-1.5 text-sm"
                        />
                        <label className="flex items-center gap-1 text-xs">
                          <input
                            type="checkbox"
                            checked={!!grp.required}
                            onChange={(e) =>
                              patchForm((p) => ({
                                ...p,
                                modifierGroups: (p.modifierGroups || []).map((g, i) => (i === gi ? { ...g, required: e.target.checked } : g)),
                              }))
                            }
                            className="rounded border-gray-300"
                          />
                          Required
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={10}
                          value={grp.min ?? 0}
                          onChange={(e) =>
                            patchForm((p) => ({
                              ...p,
                              modifierGroups: (p.modifierGroups || []).map((g, i) => (i === gi ? { ...g, min: Number(e.target.value) || 0 } : g)),
                            }))
                          }
                          className="w-12 rounded border border-gray-300 px-1 py-1 text-center text-xs"
                        />
                        <span className="text-xs text-gray-500">min</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={grp.max ?? 1}
                          onChange={(e) =>
                            patchForm((p) => ({
                              ...p,
                              modifierGroups: (p.modifierGroups || []).map((g, i) => (i === gi ? { ...g, max: Number(e.target.value) || 1 } : g)),
                            }))
                          }
                          className="w-12 rounded border border-gray-300 px-1 py-1 text-center text-xs"
                        />
                        <span className="text-xs text-gray-500">max</span>
                        <button
                          type="button"
                          onClick={() =>
                            patchForm((p) => ({ ...p, modifierGroups: (p.modifierGroups || []).filter((_, i) => i !== gi) }))
                          }
                          className="text-xs text-red-600 hover:underline"
                        >
                          Remove group
                        </button>
                      </div>
                      <div className="space-y-1.5 pl-2">
                        {(grp.options || []).map((opt, oi) => (
                          <div key={oi} className="flex items-center gap-2">
                            <input
                              type="text"
                              placeholder="Option label"
                              value={opt.label || ''}
                              onChange={(e) =>
                                patchForm((p) => ({
                                  ...p,
                                  modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                    i === gi
                                      ? { ...g, options: (g.options || []).map((o, j) => (j === oi ? { ...o, label: e.target.value } : o)) }
                                      : g
                                  ),
                                }))
                              }
                              className="flex-1 min-w-0 rounded border border-gray-300 px-2 py-1 text-sm"
                            />
                            <input
                              type="number"
                              placeholder="+₹"
                              value={opt.priceAdjust || ''}
                              onChange={(e) =>
                                patchForm((p) => ({
                                  ...p,
                                  modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                    i === gi
                                      ? { ...g, options: (g.options || []).map((o, j) => (j === oi ? { ...o, priceAdjust: Number(e.target.value) || 0 } : o)) }
                                      : g
                                  ),
                                }))
                              }
                              className="w-16 rounded border border-gray-300 px-2 py-1 text-right text-sm"
                            />
                            <span className="text-xs text-gray-500">₹</span>
                            {flags.canInventory && (
                              <select
                                value={opt.preparationId || ''}
                                onChange={(e) => {
                                  const pid = e.target.value;
                                  const prep = preparations.find((pr) => String(pr._id) === pid);
                                  patchForm((p) => ({
                                    ...p,
                                    modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                      i === gi
                                        ? {
                                            ...g,
                                            options: (g.options || []).map((o, j) =>
                                              j === oi
                                                ? {
                                                    ...o,
                                                    preparationId: pid,
                                                    ...(prep ? { label: prep.name, priceAdjust: Number(prep.price) || 0 } : {}),
                                                  }
                                                : o
                                            ),
                                          }
                                        : g
                                    ),
                                  }));
                                }}
                                className="max-w-[140px] rounded border border-gray-300 px-1 py-1 text-xs"
                                title="Inventory preparation (ingredient deduction)"
                              >
                                <option value="">No prep</option>
                                {preparations.map((pr) => (
                                  <option key={pr._id} value={pr._id}>
                                    {pr.name}
                                    {Number(pr.price) > 0 ? ` ₹${pr.price}` : ' (free)'}
                                  </option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                patchForm((p) => ({
                                  ...p,
                                  modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                    i === gi ? { ...g, options: (g.options || []).filter((_, j) => j !== oi) } : g
                                  ),
                                }))
                              }
                              className="text-xs text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            patchForm((p) => ({
                              ...p,
                              modifierGroups: (p.modifierGroups || []).map((g, i) =>
                                i === gi ? { ...g, options: [...(g.options || []), { id: `opt_${Date.now()}`, label: '', priceAdjust: 0, preparationId: '' }] } : g
                              ),
                            }))
                          }
                          className="text-xs text-primary-600 hover:underline"
                        >
                          + Add option
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      patchForm((p) => ({
                        ...p,
                        modifierGroups: [...(p.modifierGroups || []), { id: '', name: '', required: false, min: 0, max: 1, options: [] }],
                      }))
                    }
                    className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    + Add modifier group
                  </button>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">Spice level</label>
              <select
                value={form.spiceLevel}
                onChange={(e) => patchForm((p) => ({ ...p, spiceLevel: e.target.value }))}
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                {SPICE_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </div>
              </div>
            )}

            {/* Section 3 — Visibility and Promotion */}
            <div className="border-t border-gray-200 pt-4">
              <button
                type="button"
                onClick={() => setShowVisibility((v) => !v)}
                className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-800"
              >
                <svg className={`h-4 w-4 transition-transform ${showVisibility ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
                Specials, slots, sort order
              </button>
            </div>
            {showVisibility && (
              <div className="space-y-4 rounded-lg border border-gray-100 bg-surface-50/50 p-4">
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isTodaysSpecial}
                      onChange={(e) => patchForm((p) => ({ ...p, isTodaysSpecial: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">{labels.todaysSpecial}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isChefSpecial}
                      onChange={(e) => patchForm((p) => ({ ...p, isChefSpecial: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">{labels.chefSpecial}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isLimitedTime}
                      onChange={(e) => patchForm((p) => ({ ...p, isLimitedTime: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">Limited time</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isManualBestseller}
                      onChange={(e) => patchForm((p) => ({ ...p, isManualBestseller: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">Show as bestseller</span>
                  </label>
                </div>
                {form.isLimitedTime && (
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700">Available until</label>
                    <input
                      type="date"
                      value={form.limitedUntil || ''}
                      onChange={(e) => patchForm((p) => ({ ...p, limitedUntil: e.target.value }))}
                      className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                    <p className="mt-1 text-xs text-gray-500">Item will be hidden from menu after this date.</p>
                  </div>
                )}
            <Input
              type="number"
                  label="Sort order"
                  value={form.sortOrder}
                  onChange={(e) => patchForm((p) => ({ ...p, sortOrder: e.target.value }))}
                />
                {Array.isArray(restaurant?.settings?.serviceSlots) && restaurant.settings.serviceSlots.length > 0 && (
                  <div>
                    <p className="mb-2 text-sm font-medium text-gray-700">Available in ({labels.serviceSlots?.toLowerCase?.() || 'service slots'})</p>
                    <p className="mb-2 text-xs text-gray-500">Leave all unchecked for &quot;All slots&quot;</p>
                    <div className="flex flex-wrap gap-3">
                      {restaurant.settings.serviceSlots.map((slot) => (
                        <label key={slot.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={(form.availableInSlots || []).includes(slot.id)}
                            onChange={(e) => {
                              const current = form.availableInSlots || [];
                              if (e.target.checked) {
                                patchForm((p) => ({ ...p, availableInSlots: [...current, slot.id] }));
                              } else {
                                patchForm((p) => ({ ...p, availableInSlots: current.filter((id) => id !== slot.id) }));
                              }
                            }}
                            className="rounded border-gray-300"
                          />
                          <span className="text-sm text-gray-700">{slot.name} ({slot.startTime}–{slot.endTime})</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Section 4 — Kitchen and Stock */}
            <div className="border-t border-gray-200 pt-4">
              <button
                type="button"
                onClick={() => setShowKitchen((v) => !v)}
                className="flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-800"
              >
                <svg className={`h-4 w-4 transition-transform ${showKitchen ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
                Prep time, station, stock, ingredients
              </button>
            </div>
            {showKitchen && (
              <div className="space-y-4 rounded-lg border border-gray-100 bg-surface-50/50 p-4">
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    type="number"
                    label={labels.prepTime + ' (min)'}
              value={form.prepTime}
              onChange={(e) => patchForm((p) => ({ ...p, prepTime: e.target.value }))}
            />
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700">{labels.course}</label>
                    <select
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                      value={form.courseOrder}
                      onChange={(e) => patchForm((p) => ({ ...p, courseOrder: Number(e.target.value) }))}
                    >
                      <option value={1}>{labels.starters}</option>
                      <option value={2}>{labels.mainCourse}</option>
                      <option value={3}>{labels.riceBread}</option>
                      <option value={4}>{labels.desserts}</option>
                      <option value={5}>{labels.beverages}</option>
                    </select>
                  </div>
                </div>
                {restaurant?.settings?.kitchen?.stations?.length > 0 && (
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700">{labels.station} (optional)</label>
                    <select
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                      value={form.stationName}
                      onChange={(e) => patchForm((p) => ({ ...p, stationName: e.target.value }))}
                    >
                      <option value="">Auto (based on {labels.course.toLowerCase()})</option>
                      {restaurant.settings.kitchen.stations.map((s) => (
                        <option key={s.name} value={s.name}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.stockTrackingEnabled}
                      onChange={(e) => patchForm((p) => ({ ...p, stockTrackingEnabled: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">Track daily stock</span>
                  </label>
                  {form.stockTrackingEnabled && (
                    <div className="mt-2">
                      <label className="mb-1 block text-xs text-gray-600">Daily stock (portions)</label>
                      <Input
                        type="number"
                        min={0}
                        value={form.dailyStock}
                        onChange={(e) => patchForm((p) => ({ ...p, dailyStock: e.target.value }))}
                        placeholder="e.g. 20"
                        className="w-32"
                      />
                      <p className="mt-1 text-xs text-gray-500">Resets every midnight. Item auto-disables when sold out.</p>
                    </div>
                  )}
                </div>
                <Input
                  label="Ingredients (optional)"
                  value={form.ingredients}
                  onChange={(e) => patchForm((p) => ({ ...p, ingredients: e.target.value }))}
                  placeholder="e.g. Paneer, tomatoes, spices"
                />
                <Input
                  label="Allergens (optional, comma-separated)"
                  value={form.allergens}
                  onChange={(e) => patchForm((p) => ({ ...p, allergens: e.target.value }))}
                  placeholder="e.g. Dairy, Nuts"
                />
                <Input
                  label="Taste profile (optional)"
                  value={form.tasteProfile}
                  onChange={(e) => patchForm((p) => ({ ...p, tasteProfile: e.target.value }))}
                  placeholder="e.g. Creamy, mild, smoky"
                />
                {editingId && (
                  <Input
                    label="Unavailable reason (optional)"
                    value={form.unavailableReason}
                    onChange={(e) => patchForm((p) => ({ ...p, unavailableReason: e.target.value }))}
                    placeholder="e.g. Sold out, Not today"
                    maxLength={100}
                  />
                )}
              </div>
            )}
          </div>
          <div className="flex gap-2 border-t border-gray-200 bg-white px-5 py-3">
            <Button type="submit">{editingId ? 'Save' : 'Add'}</Button>
            <Button type="button" variant="secondary" onClick={requestClose}>Cancel</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
