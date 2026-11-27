import { useState, useEffect, useRef } from 'react';
import AllergenNutritionFields from './AllergenNutritionFields.jsx';
import axios from '../../api/axiosInstance.js';
import { uploadImage } from '../../api/uploadImage.js';
import Button from '../ui/Button.jsx';
import Input from '../ui/Input.jsx';
import Alert from '../ui/Alert.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import { resolveZonePrice } from '../../utils/zonePrice.js';
import AddonsEditor from '../owner/AddonsEditor.jsx';
import { SPICE_OPTIONS, getOrderedTemplates } from './variantTemplates.js';
import { SERVICE_TYPES, SERVICE_TYPE_LABELS } from '../../utils/serviceTypes.js';
import { CHANNEL_KEYS, CHANNEL_ROWS, buildChannelVariants } from '../../utils/channelPrice.js';

// Derive a URL-safe slug from a label — used for price-variant keys
function slugFromLabel(label) {
  return label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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
  priceVariants: [],
  variantType: '',
  ingredients: '',
  allergens: '',
  // flags.allergensNutrition: the chips + note + nutrition editor's state.
  dishInfo: { allergens: [], note: '', nutrition: {} },
  tasteProfile: '',
  unavailableReason: '',
  isTodaysSpecial: false,
  isChefSpecial: false,
  taxExempt: false,
  serviceTypes: [...SERVICE_TYPES],
  isManualBestseller: false,
  isLimitedTime: false,
  limitedUntil: '',
  modifierGroups: [],
  upsellItemIds: [],
  availableInSlots: [],
  stockTrackingEnabled: false,
  dailyStock: '',
  isCombo: false,
  comboItems: [],
  zonePricingMode: 'inherit',
  itemZonePriceAc: '',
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
    priceVariants: Array.isArray(item.priceVariants) && item.priceVariants.length > 0
      ? item.priceVariants.map((v) => ({
          key: v.key,
          label: v.label,
          price: v.price,
          zonePriceAc: v.zonePrices?.find((z) => z.zone === 'ac')?.price ?? '',
        }))
      : [],
    zonePricingMode: item.zonePricingMode || 'inherit',
    itemZonePriceAc: item.zonePrices?.find((z) => z.zone === 'ac')?.price ?? '',
    variantType: item.variantType || '',
    ingredients: item.ingredients || '',
    allergens: Array.isArray(item.allergens) ? item.allergens.join(', ') : (item.allergens || ''),
    dishInfo: {
      allergens: Array.isArray(item.allergens) ? [...item.allergens] : [],
      note: item.allergenNote || '',
      nutrition: item.nutrition ? { ...item.nutrition } : {},
    },
    tasteProfile: item.tasteProfile || '',
    unavailableReason: isEdit ? (item.unavailableReason || '') : '',
    isTodaysSpecial: item.isTodaysSpecial === true,
    isChefSpecial: item.isChefSpecial === true,
    taxExempt: item.taxExempt === true,
    // Absent means all three, so an untouched item shows every box ticked.
    serviceTypes: Array.isArray(item.serviceTypes) && item.serviceTypes.length > 0
      ? item.serviceTypes
      : [...SERVICE_TYPES],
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
            zonePriceAc: o.zonePrices?.find((z) => z.zone === 'ac')?.price ?? '',
            // Size scoping + per-size stock (#11). Both paths rebuild options
            // field-by-field, so anything not named here is dropped on save.
            variantKeys: Array.isArray(o.variantKeys) ? o.variantKeys.map(String) : undefined,
            variantLinks: Array.isArray(o.variantLinks)
              ? o.variantLinks.map((l) => ({
                  variantKey: String(l.variantKey),
                  ingredientId: l.ingredientId ? String(l.ingredientId) : undefined,
                  quantity: l.quantity,
                  unit: l.unit,
                }))
              : undefined,
          })),
        }))
      : [],
    upsellItemIds: Array.isArray(item.upsellItemIds) ? item.upsellItemIds.map((id) => String(id?._id ?? id)) : [],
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
  const panelRef = useRef(null);
  const [form, setForm] = useState(BLANK);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const [showCustomization, setShowCustomization] = useState(flags.isCafeOrQsr);
  const [showVisibility, setShowVisibility] = useState(false);
  const dishInfoOn = restaurant?.flags?.allergensNutrition === true;
  const [showDishInfo, setShowDishInfo] = useState(false);
  // Category is picked from the ones that already exist; "+ New category"
  // swaps in a name box. A free-text box with browser suggestions used to sit
  // here: the suggestions were easy to miss (phones especially) and a typo made
  // a new category without anyone noticing.
  const categoryOptions = [...new Set(
    [...(categories || []), item?.category]
      .map((c) => (typeof c === 'string' ? c : c?.name))
      .filter((c) => typeof c === 'string' && c.trim()),
  )].sort((a, b) => a.localeCompare(b));
  const [addingCategory, setAddingCategory] = useState(categoryOptions.length === 0);
  const [showKitchen, setShowKitchen] = useState(flags.isRestroLike || flags.isCloudKitchen);
  const editingId = mode === 'edit' ? item?._id : null;
  // Ingredients for the per-size packet picker (#11). Fetched lazily — only an
  // item with more than one size can use it, so most drawers never ask.
  const [addonIngredients, setAddonIngredients] = useState([]);

  // Load ingredients once the drawer is open on a multi-size item. Guarded on
  // size count so a plain item never pays for a request it cannot use, and
  // failures stay silent — the panel simply hides the stock rows.
  useEffect(() => {
    if (!open) return;
    if ((form.priceVariants || []).length <= 1) return;
    if (addonIngredients.length) return;
    let dead = false;
    axios
      .get(`/restaurants/${restaurant._id}/inventory/ingredients`)
      .then((r) => {
        const list = Array.isArray(r.data) ? r.data : r.data?.ingredients || [];
        if (!dead) setAddonIngredients(list);
      })
      .catch(() => {});
    return () => { dead = true; };
  }, [open, form.priceVariants, restaurant?._id, addonIngredients.length]);

  const orderedTemplates = getOrderedTemplates(restaurant?.segment);

  // Seed form each time the drawer opens.
  useEffect(() => {
    if (!open) return;
    setForm(seedFromItem(item, mode));
    // Open the section when the dish already has something in it.
    setShowDishInfo(Boolean(item && ((item.allergens || []).length || item.allergenNote || item.nutrition)));
    setAddingCategory(categoryOptions.length === 0);
    setError('');
    setImageError('');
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

  // Focus management: move focus into the dialog on open, trap Tab within it,
  // and restore focus to the previously focused element on close.
  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const panel = panelRef.current;
    const getFocusable = () =>
      panel
        ? Array.from(
            panel.querySelectorAll(
              'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          )
        : [];
    const focusables = getFocusable();
    if (focusables[0]) focusables[0].focus();
    const onKeyDown = (e) => {
      if (e.key !== 'Tab') return;
      const items = getFocusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    panel?.addEventListener('keydown', onKeyDown);
    return () => {
      panel?.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchForm = (u) => { setDirty(true); setForm(u); };

  const requestClose = () => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    onClose();
  };

  /**
   * Channel pricing — a dine-in price and a takeaway price on one item.
   *
   * Gated per outlet: the flag decides whether the OWNER is shown these controls. It does
   * not gate the runtime — channelPrice.js keeps resolving these prices for any item that
   * already carries the keys, so turning the flag off never re-prices a menu.
   * Cloud kitchens have no dine-in, so the whole idea is meaningless there.
   */
  const channelPricingOn =
    restaurant?.flags?.channelPricing === true && restaurant?.segment !== 'cloud_kitchen';
  const isChannelForm = form.priceVariants.some((v) => CHANNEL_KEYS.includes(v.key));
  const channelPriceFor = (key) => form.priceVariants.find((v) => v.key === key)?.price ?? '';

  const setChannelPricing = (on) => {
    patchForm((p) => (on
      ? { ...p, variantType: 'custom', priceVariants: CHANNEL_ROWS.map((r) => ({ ...r, price: p.price ?? '', zonePriceAc: '' })) }
      : { ...p, variantType: '', priceVariants: [] }));
  };

  const updateChannelPrice = (key, value) => {
    patchForm((p) => ({
      ...p,
      priceVariants: p.priceVariants.map((v) => (v.key === key ? { ...v, price: value } : v)),
    }));
  };

  // Sizes and channel pricing both live in priceVariants, so an item can only be one or
  // the other — there is nowhere to put a Half-takeaway price, and the POS hides the
  // variant picker entirely once a channel key is present, which would make Half/Full
  // unpickable. The size editor therefore ignores channel variants outright.
  const usePriceVariants = form.priceVariants.length > 0 && !isChannelForm;
  const applyVariantTemplate = (templateId) => {
    const t = orderedTemplates.find((x) => x.id === templateId);
    if (!t) return;
    patchForm((p) => ({
      ...p,
      variantType: t.variantType,
      priceVariants: t.variants.length
        ? t.variants.map((v) => ({ key: v.key, label: v.label, price: '', zonePriceAc: '' }))
        : p.priceVariants.length ? p.priceVariants : [{ key: 'default', label: 'Default', price: '', zonePriceAc: '' }],
    }));
  };
  const addPriceVariant = () => {
    patchForm((p) => ({
      ...p,
      variantType: 'portion',
      priceVariants: [...p.priceVariants, { key: '', label: '', price: '', zonePriceAc: '' }],
    }));
  };
  const updatePriceVariant = (index, field, value) => {
    patchForm((p) => {
      const next = [...p.priceVariants];
      if (field === 'label') {
        // Derive key from label automatically — no manual key input
        next[index] = { ...next[index], label: value, key: slugFromLabel(value) };
      } else {
        next[index] = { ...next[index], [field]: value };
      }
      return { ...p, variantType: 'portion', priceVariants: next };
    });
  };
  const removePriceVariant = (index) => {
    patchForm((p) => ({ ...p, priceVariants: p.priceVariants.filter((_, i) => i !== index) }));
  };

  const handleImageUpload = (e) => {
    const file = e.target?.files?.[0];
    e.target.value = ''; // allow re-selecting the same file after an error
    if (!file) return;
    setImageError('');
    setUploadingImage(true);
    uploadImage(file)
      .then((url) => patchForm((p) => ({ ...p, imageUrl: url })))
      .catch((err) => setImageError(err.message))
      .finally(() => setUploadingImage(false));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (uploadingImage) return; // saving now would store the dish without its photo
    setError('');
    let price = Number(form.price) || 0;
    let priceVariants = undefined;
    const zonePricingMode = form.zonePricingMode || 'inherit';
    if (isChannelForm) {
      // Dine-in FIRST: `price` below is taken from priceVariants[0], and channelVariant()
      // falls back to dine-in for any channel it does not recognise, so a takeaway-first
      // item would price a delivery order at the takeaway rate.
      priceVariants = buildChannelVariants({
        dinein: channelPriceFor('dinein'),
        takeaway: channelPriceFor('takeaway'),
        base: form.price,
      });
      price = priceVariants[0].price;
    } else if (usePriceVariants && form.priceVariants.length > 0) {
      priceVariants = form.priceVariants
        .map((v) => {
          const base = {
            key: String(v.key).trim() || 'default',
            label: String(v.label).trim() || v.key,
            price: Number(v.price) || 0,
          };
          // Attach per-variant AC zone price when mode is explicit and value is provided
          if (zonePricingMode === 'explicit' && v.zonePriceAc !== '' && v.zonePriceAc != null) {
            const acPrice = Number(v.zonePriceAc);
            if (!isNaN(acPrice)) base.zonePrices = [{ zone: 'ac', price: acPrice }];
          }
          return base;
        })
        .filter((v) => v.key && v.label);
      if (priceVariants.length > 0) price = priceVariants[0].price;
    }

    // Item-level AC zone price (for no-size items, explicit mode)
    let itemZonePrices = undefined;
    if (zonePricingMode === 'explicit' && !usePriceVariants && form.itemZonePriceAc !== '' && form.itemZonePriceAc != null) {
      const acPrice = Number(form.itemZonePriceAc);
      if (!isNaN(acPrice)) itemZonePrices = [{ zone: 'ac', price: acPrice }];
    }

    // A "new" category that is an existing one apart from case or spacing
    // ("desserts", "Desserts ") is the existing one — never a near-duplicate.
    const typedCategory = String(form.category || '').trim().replace(/\s+/g, ' ');
    const category = categoryOptions.find((c) => c.toLowerCase() === typedCategory.toLowerCase()) ?? typedCategory;

    const payload = {
      ...form,
      category,
      price,
      prepTime: Number(form.prepTime) || 10,
      sortOrder: Number(form.sortOrder) || 0,
      courseOrder: Number(form.courseOrder) || 3,
      imageUrl: form.imageUrl || undefined,
      priceVariants: priceVariants && priceVariants.length > 0 ? priceVariants : undefined,
      variantType: form.variantType && ['portion', 'zone', 'serving', 'piece', 'custom'].includes(form.variantType) ? form.variantType : undefined,
      ingredients: form.ingredients?.trim() || undefined,
      allergens: dishInfoOn
        ? form.dishInfo.allergens
        : (form.allergens ? form.allergens.split(',').map((a) => a.trim()).filter(Boolean) : undefined),
      // Sent only with the feature on, so a store without it never touches them.
      ...(dishInfoOn ? { allergenNote: form.dishInfo.note, nutrition: form.dishInfo.nutrition } : {}),
      dishInfo: undefined,
      tasteProfile: form.tasteProfile?.trim() || undefined,
      unavailableReason: form.unavailableReason?.trim()?.slice(0, 100) || undefined,
      isTodaysSpecial: !!form.isTodaysSpecial,
      isChefSpecial: !!form.isChefSpecial,
      taxExempt: !!form.taxExempt,
      // null when everything is ticked, so an unrestricted item keeps NO field
      // rather than storing a full array — one meaning, one encoding.
      serviceTypes: form.serviceTypes.length === SERVICE_TYPES.length ? null : form.serviceTypes,
      isManualBestseller: !!form.isManualBestseller,
      isLimitedTime: !!form.isLimitedTime,
      limitedUntil: form.isLimitedTime && form.limitedUntil ? new Date(form.limitedUntil).toISOString() : undefined,
      // Always send the real array, including an EMPTY one — collapsing an empty
      // array to `undefined` here used to mean "remove the last add-on group and
      // Save" silently omitted modifierGroups from the request body entirely
      // (JSON.stringify drops undefined keys), so the server's allow-list update
      // (`if (updates[k] !== undefined) filtered[k] = updates[k]`) never touched
      // the field and the old groups stayed in place despite a 200 response.
      modifierGroups: Array.isArray(form.modifierGroups)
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
              // Size scoping + per-size stock (#11).
              if (Array.isArray(o.variantKeys) && o.variantKeys.length) {
                row.variantKeys = o.variantKeys.map(String);
              }
              if (Array.isArray(o.variantLinks) && o.variantLinks.length) {
                row.variantLinks = o.variantLinks
                  .filter((l) => l?.variantKey && l?.ingredientId)
                  .map((l) => ({
                    variantKey: String(l.variantKey),
                    ingredientId: String(l.ingredientId),
                    quantity: Number(l.quantity) || 0,
                    unit: (l.unit || 'piece').trim(),
                  }));
                if (!row.variantLinks.length) delete row.variantLinks;
              }
              const zAc = o.zonePriceAc;
              if (zAc !== '' && zAc != null && !isNaN(Number(zAc))) row.zonePrices = [{ zone: 'ac', price: Number(zAc) }];
              return row;
            }),
          }))
        : undefined,
      upsellItemIds: Array.isArray(form.upsellItemIds) ? form.upsellItemIds : [],
      availableInSlots: Array.isArray(form.availableInSlots) && form.availableInSlots.length > 0 ? form.availableInSlots : undefined,
      stockTrackingEnabled: !!form.stockTrackingEnabled,
      dailyStock: form.stockTrackingEnabled ? (Number(form.dailyStock) || 0) : 0,
      // Zone pricing fields
      zonePricingMode,
      zonePrices: itemZonePrices,
      itemZonePriceAc: undefined, // strip local form field from API payload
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

  /**
   * A store with no delivery should not be asked about it. Delivery then
   * MIRRORS takeaway rather than being dropped: both mean "packed", so if the
   * owner enables delivery later, packed dishes are already available and
   * dine-in-only ones are already excluded — no silent re-configuration.
   */
  const deliveryOffered =
    restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen';
  const visibleServiceTypes = deliveryOffered ? SERVICE_TYPES : ['dine_in', 'takeaway'];

  const nextServiceTypes = (current, toggled, checked) => {
    const wanted = new Set(current);
    if (checked) wanted.add(toggled); else wanted.delete(toggled);
    if (!deliveryOffered) {
      if (wanted.has('takeaway')) wanted.add('delivery');
      else wanted.delete('delivery');
    }
    // Rebuilt from SERVICE_TYPES so the stored order is canonical.
    return SERVICE_TYPES.filter((x) => wanted.has(x));
  };

  if (!open) return null;

  // z-50: above the mobile bottom nav, which is also fixed at z-40 — at equal
  // stacking the nav wins on DOM order and covers the Save/Cancel row.
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/50" onClick={requestClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={editingId ? 'Edit menu item' : 'Add menu item'}
        className="absolute inset-y-0 right-0 flex h-[100dvh] w-full max-w-xl flex-col bg-white shadow-xl motion-safe:transition-transform"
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
              {addingCategory ? (
                <>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label htmlFor="menu-item-category" className="block text-sm font-medium text-gray-700">New category name</label>
                    {categoryOptions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => { setAddingCategory(false); patchForm((p) => ({ ...p, category: '' })); }}
                        className="text-xs font-medium text-primary-600 hover:underline"
                      >
                        Back to list
                      </button>
                    )}
                  </div>
                  <input
                    id="menu-item-category"
                    value={form.category}
                    onChange={(e) => patchForm((p) => ({ ...p, category: e.target.value }))}
                    placeholder={flags.isCafe ? 'e.g. Coffee, Snacks' : flags.isCloudKitchen ? 'e.g. Combos, Sides' : 'e.g. Starters'}
                    maxLength={80}
                    required
                    autoFocus={categoryOptions.length > 0}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                  />
                </>
              ) : (
                <>
                  <label htmlFor="menu-item-category" className="mb-1 block text-sm font-medium text-gray-700">Category</label>
                  <select
                    id="menu-item-category"
                    value={categoryOptions.includes(form.category) ? form.category : ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === '__new__') {
                        setAddingCategory(true);
                        patchForm((p) => ({ ...p, category: '' }));
                        return;
                      }
                      patchForm((p) => ({ ...p, category: v }));
                    }}
                    required
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                  >
                    <option value="">Choose a category</option>
                    {categoryOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                    <option value="__new__">+ New category</option>
                  </select>
                </>
              )}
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
            {/* Base price (always shown) */}
            <Input
              type="number"
              step="0.01"
              label="Price (₹)"
              value={form.price}
              onChange={(e) => patchForm((p) => ({ ...p, price: e.target.value }))}
              required={!usePriceVariants && !isChannelForm}
            />

            {/*
              Next to the price, not buried under "Specials", because it changes what
              the customer pays. A sealed bottle sold at its printed MRP already has tax
              in that number; adding the outlet's GST on top charges it twice.

              The flag is snapshotted onto the order line at punch time, so ticking this
              never re-taxes a bill that has already been printed or settled.
            */}
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-gray-200 bg-surface-50 p-3">
              <input
                type="checkbox"
                checked={!!form.taxExempt}
                onChange={(e) => patchForm((p) => ({ ...p, taxExempt: e.target.checked }))}
                className="mt-0.5 rounded border-gray-300"
              />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-gray-800">No GST on this item</span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  For packaged goods sold at a printed MRP — bottled soft drinks, mineral
                  water, branded snacks. Their price already includes tax, so the outlet&apos;s
                  GST must not be added again. Leave this off for anything you make in the
                  kitchen, including fresh juice, lassi and milkshakes.
                </span>
              </span>
            </label>

            {/* Channel pricing — a different price when the dish is packed to go.
                Its own box rather than another size template, because staff never pick
                it: the order's Dine-in/Takeaway toggle decides. */}
            {channelPricingOn && (
              <div className="rounded-xl border border-gray-200 bg-surface-50 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-800">
                      Channel pricing
                      <span className="ml-1 text-xs font-semibold text-gray-400">· optional</span>
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      Charge less (or more) when the dish is packed to go — ₹230 on the table, ₹210 takeaway.
                    </p>
                  </div>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-bold text-gray-700 select-none">
                    <input
                      type="checkbox"
                      aria-label="Charge a different amount when packed"
                      checked={isChannelForm}
                      onChange={(e) => setChannelPricing(e.target.checked)}
                      className="rounded border-gray-300"
                    />
                    Different when packed
                  </label>
                </div>

                {isChannelForm && (
                  <div className="mt-3 space-y-2">
                    {CHANNEL_ROWS.map((row) => (
                      <div key={row.key} className="flex items-center gap-2">
                        <span className="w-24 shrink-0 text-sm font-medium text-gray-700">{row.label}</span>
                        <span className="shrink-0 text-sm text-gray-500">₹</span>
                        <input
                          type="number"
                          step="0.01"
                          aria-label={`${row.label} price`}
                          placeholder={row.label}
                          value={channelPriceFor(row.key)}
                          onChange={(e) => updateChannelPrice(row.key, e.target.value)}
                          className="w-28 rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                        />
                      </div>
                    ))}
                    <p className="flex items-start gap-1.5 text-xs text-gray-500">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                        strokeLinecap="round" aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400">
                        <circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" />
                      </svg>
                      Staff never pick this — it follows the order&apos;s Dine-in/Takeaway toggle.
                      An item priced this way can&apos;t also have sizes.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Price by size — compact optional box */}
            <div className={`rounded-xl border border-gray-200 bg-surface-50 p-3 ${isChannelForm ? 'opacity-50' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900">
                    Price by size
                    <span className="ml-1 text-xs font-semibold text-gray-400">· optional</span>
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    Same item in sizes/portions, each a full price (Half ₹120 · Full ₹200). Most items don&apos;t need this.
                  </p>
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-bold text-gray-700 select-none">
                  <input
                    type="checkbox"
                    aria-label="Add sizes"
                    checked={usePriceVariants}
                    // Both live in priceVariants, so they cannot coexist. Disabled rather
                    // than silently clobbering the takeaway price the owner just set.
                    disabled={isChannelForm}
                    title={isChannelForm ? 'Turn off the takeaway price to use sizes' : undefined}
                    onChange={() => {
                      if (usePriceVariants) {
                        patchForm((p) => ({ ...p, priceVariants: [], variantType: '' }));
                      } else {
                        addPriceVariant();
                      }
                    }}
                    className="rounded border-gray-300 disabled:cursor-not-allowed"
                  />
                  Add sizes
                </label>
              </div>

              {usePriceVariants && (
                <div className="mt-3 space-y-2">
                  {/* Quick-fill template buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {orderedTemplates
                      .filter((t) => t.id !== 'custom' && t.variants.length > 0)
                      .slice(0, 4)
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => applyVariantTemplate(t.id)}
                          className="rounded border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-600 hover:border-primary-400 hover:bg-primary-50 hover:text-primary-700 transition-colors"
                        >
                          {t.label}
                        </button>
                      ))}
                  </div>

                  {/* Size rows — label + Non-AC price + optional AC column */}
                  {form.priceVariants.map((v, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        aria-label="Size label"
                        placeholder="Label (e.g. Full)"
                        value={v.label}
                        onChange={(e) => updatePriceVariant(i, 'label', e.target.value)}
                        className="flex-1 min-w-0 rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                      />
                      <span className="shrink-0 text-sm text-gray-500">₹</span>
                      <input
                        type="number"
                        step="0.01"
                        aria-label={form.zonePricingMode === 'explicit' ? 'Non-AC price' : 'Size price'}
                        placeholder={form.zonePricingMode === 'explicit' ? 'Non-AC' : 'Price'}
                        value={v.price}
                        onChange={(e) => updatePriceVariant(i, 'price', e.target.value)}
                        className="w-20 rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                      />
                      {/* AC price column — explicit mode */}
                      {form.zonePricingMode === 'explicit' && (
                        <>
                          <span className="shrink-0 text-xs font-semibold text-primary-600">AC ₹</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label={`AC price for ${v.label || `size ${i + 1}`}`}
                            placeholder="AC price"
                            value={v.zonePriceAc || ''}
                            onChange={(e) => updatePriceVariant(i, 'zonePriceAc', e.target.value)}
                            className="w-20 rounded-lg border border-primary-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                          />
                        </>
                      )}
                      {/* Auto mode computed AC hint */}
                      {form.zonePricingMode === 'inherit' && restaurant?.settings?.zonePricing?.ac && Number(v.price) > 0 && (
                        <span className="shrink-0 text-xs text-gray-500">
                          AC: ₹{resolveZonePrice({ price: Number(v.price) }, { zone: 'ac', mode: 'inherit', globalZoneCfg: restaurant.settings.zonePricing })}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove size ${v.label || i + 1}`}
                        onClick={() => removePriceVariant(i)}
                        className="shrink-0 rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                          <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={addPriceVariant}
                    className="flex items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:border-primary-400 hover:bg-primary-50 hover:text-primary-700 transition-colors"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                    Add size
                  </button>
                </div>
              )}
            </div>

            {/* AC Pricing — compact zone pricing mode control */}
            <div className="rounded-xl border border-gray-200 bg-surface-50 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900">
                    AC pricing
                    <span className="ml-1 text-xs font-normal text-gray-400">· dine-in AC tables only</span>
                  </p>
                  {form.zonePricingMode === 'inherit' && !restaurant?.settings?.zonePricing?.ac && (
                    <p className="mt-0.5 text-xs text-gray-400">
                      Auto applies the global AC markup — set one in Settings to activate.
                    </p>
                  )}
                  {form.zonePricingMode === 'inherit' && restaurant?.settings?.zonePricing?.ac && (
                    <p className="mt-0.5 text-xs text-gray-500">
                      Global markup:{' '}
                      {restaurant.settings.zonePricing.ac.type === 'percent'
                        ? `+${restaurant.settings.zonePricing.ac.value}%`
                        : `+₹${restaurant.settings.zonePricing.ac.value}`}
                    </p>
                  )}
                  {form.zonePricingMode === 'explicit' && (
                    <p className="mt-0.5 text-xs text-gray-500">
                      Enter an AC price for each size{usePriceVariants ? '' : ' below'}. Non-AC = base price.
                    </p>
                  )}
                  {form.zonePricingMode === 'none' && (
                    <p className="mt-0.5 text-xs text-gray-400">No AC surcharge — same price in all zones.</p>
                  )}
                </div>
                {/* Segmented mode selector */}
                <div
                  className="flex shrink-0 overflow-hidden rounded-lg border border-gray-300 bg-white text-xs font-semibold"
                  role="group"
                  aria-label="AC pricing mode"
                >
                  {[['inherit', 'Auto'], ['explicit', 'Custom'], ['none', 'None']].map(([m, mlabel], idx) => (
                    <button
                      key={m}
                      type="button"
                      aria-label={`AC pricing ${mlabel}`}
                      aria-pressed={form.zonePricingMode === m}
                      onClick={() => patchForm((p) => ({ ...p, zonePricingMode: m }))}
                      className={`px-3 py-1.5 transition-colors ${
                        form.zonePricingMode === m
                          ? 'bg-primary-500 text-white'
                          : 'text-gray-600 hover:bg-primary-50 hover:text-primary-700'
                      }${idx > 0 ? ' border-l border-gray-300' : ''}`}
                    >
                      {mlabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom mode + no sizes: item-level AC price field */}
              {form.zonePricingMode === 'explicit' && !usePriceVariants && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="shrink-0 text-xs font-medium text-gray-600" htmlFor="item-zone-ac-price">
                    AC price (₹)
                  </label>
                  <input
                    id="item-zone-ac-price"
                    type="number"
                    step="0.01"
                    min="0"
                    aria-label="AC price for this item"
                    placeholder="AC price"
                    value={form.itemZonePriceAc}
                    onChange={(e) => patchForm((p) => ({ ...p, itemZonePriceAc: e.target.value }))}
                    className="w-28 rounded-lg border border-primary-300 px-2.5 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                  />
                  {Number(form.price) > 0 && (
                    <span className="text-xs text-gray-500">Non-AC = ₹{form.price}</span>
                  )}
                </div>
              )}

              {/* Auto mode + no sizes: computed AC price hint */}
              {form.zonePricingMode === 'inherit' && !usePriceVariants && restaurant?.settings?.zonePricing?.ac && Number(form.price) > 0 && (
                <p className="mt-2 text-xs text-gray-600">
                  AC price for this item:{' '}
                  <span className="font-semibold text-primary-700">
                    ₹{resolveZonePrice({ price: Number(form.price) }, { zone: 'ac', mode: 'inherit', globalZoneCfg: restaurant.settings.zonePricing })}
                  </span>
                </p>
              )}
            </div>

            <div data-image-field>
              <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="dish-photo">Image</label>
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
                  id="dish-photo"
                  type="file"
                  accept="image/*"
                  aria-label="Dish photo"
                  onChange={handleImageUpload}
                  disabled={uploadingImage}
                  className="text-sm"
                />
                {uploadingImage && <span className="text-sm text-gray-500">Uploading…</span>}
              </div>
              <p className="mt-1 text-xs text-gray-500">JPG, PNG or WEBP, up to 5 MB.</p>
              {imageError && <p role="alert" className="mt-1 text-sm text-red-600">{imageError}</p>}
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
                {/* Add-ons & choices — AddonsEditor */}
                <AddonsEditor
                  value={form.modifierGroups || []}
                  onChange={(g) => patchForm((p) => ({ ...p, modifierGroups: g }))}
                  preparations={preparations}
                  priceVariants={form.priceVariants || []}
                  ingredients={addonIngredients}
                />

                {/* Upsell items — pitched as "Goes well with" in the POS add-on
                    sheet; each tap adds a SEPARATE line (own count, own sales,
                    own inventory). Drinks belong here, not in add-ons. */}
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">Upsell items <span className="text-xs font-normal text-gray-400">— shown as “Goes well with” (max 6)</span></label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {(form.upsellItemIds || []).map((id) => {
                      const linked = (items || []).find((it) => String(it._id) === String(id));
                      return (
                        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                          {linked?.name || 'Item'}
                          <button
                            type="button"
                            aria-label={`Remove ${linked?.name || 'item'} from upsell`}
                            onClick={() => patchForm((p) => ({ ...p, upsellItemIds: p.upsellItemIds.filter((x) => String(x) !== String(id)) }))}
                            className="text-emerald-600 hover:text-emerald-900 font-bold"
                          >×</button>
                        </span>
                      );
                    })}
                  </div>
                  <select
                    value=""
                    aria-label="Add upsell item"
                    disabled={(form.upsellItemIds || []).length >= 6}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (!id) return;
                      patchForm((p) => ({ ...p, upsellItemIds: [...(p.upsellItemIds || []), id] }));
                    }}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2"
                  >
                    <option value="">Add an item to suggest…</option>
                    {(items || [])
                      .filter((it) => String(it._id) !== String(item?._id) && !(form.upsellItemIds || []).some((x) => String(x) === String(it._id)))
                      .map((it) => (
                        <option key={it._id} value={it._id}>{it.name} — ₹{it.price}</option>
                      ))}
                  </select>
                </div>
                {/* Spice level */}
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
                Specials, where it&apos;s sold, slots, sort order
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
                  {/* Where this item can be sold. All three is the default; an
                      item with every box ticked stores no restriction at all. */}
                  <div className="col-span-full">
                    <p className="mb-1.5 text-sm font-medium text-gray-700">Available for</p>
                    <div className="flex flex-wrap gap-4">
                      {visibleServiceTypes.map((t) => (
                        <label key={t} className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={form.serviceTypes.includes(t)}
                            onChange={(e) =>
                              patchForm((p) => ({
                                ...p,
                                // Rebuilt from SERVICE_TYPES rather than appended, so the
                                // stored order is canonical and never depends on click order.
                                serviceTypes: nextServiceTypes(p.serviceTypes, t, e.target.checked),
                              }))
                            }
                            className="rounded border-gray-300"
                          />
                          <span className="text-sm text-gray-700">{SERVICE_TYPE_LABELS[t]}</span>
                        </label>
                      ))}
                    </div>
                    {form.serviceTypes.length === 0 && (
                      <p className="mt-1.5 text-sm text-danger-700">
                        Pick at least one. To stop selling this item, mark it unavailable instead.
                      </p>
                    )}
                  </div>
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

            {/* Section — Allergens & nutrition (flags.allergensNutrition) */}
            {dishInfoOn && (
              <div className="border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setShowDishInfo((v) => !v)}
                  aria-expanded={showDishInfo}
                  className="flex w-full items-center gap-2 text-left text-sm font-semibold text-gray-800"
                >
                  <svg className={`h-4 w-4 transition-transform ${showDishInfo ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                  Allergens &amp; nutrition
                  {form.dishInfo.allergens.length > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{form.dishInfo.allergens.length}</span>
                  )}
                </button>
                {showDishInfo && (
                  <div className="mt-3 rounded-lg border border-gray-100 bg-surface-50/50 p-4">
                    <AllergenNutritionFields
                      value={form.dishInfo}
                      onChange={(next) => patchForm((p) => ({ ...p, dishInfo: next }))}
                    />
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
                {!dishInfoOn && (
                  <Input
                    label="Allergens (optional, comma-separated)"
                    value={form.allergens}
                    onChange={(e) => patchForm((p) => ({ ...p, allergens: e.target.value }))}
                    placeholder="e.g. Dairy, Nuts"
                  />
                )}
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
          <div className="flex gap-2 border-t border-gray-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {/* An item sellable in no channel would exist but be unreachable —
                the owner already has "unavailable" for taking it off sale. */}
            <Button type="submit" disabled={form.serviceTypes.length === 0 || uploadingImage}>
              {editingId ? 'Save' : 'Add'}
            </Button>
            <Button type="button" variant="secondary" onClick={requestClose}>Cancel</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
