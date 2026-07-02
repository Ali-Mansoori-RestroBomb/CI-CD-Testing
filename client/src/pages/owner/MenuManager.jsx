import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { hasPlanFeature } from '../../config/plans.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconMenu, IconDocument } from '../../components/icons/index.jsx';
import { getLabels } from '../../utils/labels.js';
import { resolveZonePrice } from '../../utils/zonePrice.js';
import ItemMappingWizard from '../../components/aggregator/ItemMappingWizard.jsx';
import AddonsEditor from '../../components/owner/AddonsEditor.jsx';

// Derive a URL-safe slug from a label — used for price-variant keys
function slugFromLabel(label) {
  return label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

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

export default function MenuManager() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const labels = getLabels(restaurant?.segment);
  const isCafe = restaurant?.segment === 'cafe';
  const orderedTemplates = getOrderedTemplates(restaurant?.segment);
  const canImportCsv = restaurant && hasPlanFeature(restaurant, 'csvImport');
  const aggregatorOn = restaurant && hasPlanFeature(restaurant, 'aggregatorSync');
  const [wizardVendor, setWizardVendor] = useState(null);
  const canInventory = restaurant && hasPlanFeature(restaurant, 'inventory');
  const canFixedCombo = restaurant?.segment === 'qsr' && hasPlanFeature(restaurant, 'fixedCombos');
  const [preparations, setPreparations] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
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
    zonePricingMode: 'inherit',
    itemZonePriceAc: '',
  });
  const [uploadingImage, setUploadingImage] = useState(false);
  const [categories, setCategories] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');
  const [vegFilter, setVegFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [importMode, setImportMode] = useState('merge');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [importFile, setImportFile] = useState(null);
  const [importDropActive, setImportDropActive] = useState(false);
  const [zomatoSyncMessage, setZomatoSyncMessage] = useState(null);
  const [showBulkApply, setShowBulkApply] = useState(false);
  const [bulkTemplateId, setBulkTemplateId] = useState('');
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkApplying, setBulkApplying] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  const moreMenuRef = useRef(null);
  const deleteConfirmTimerRef = useRef(null);
  const csvFileInputRef = useRef(null);
  const isRestroLike = ['restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'].includes(restaurant?.segment);
  const isCafeOrQsr = ['cafe', 'qsr'].includes(restaurant?.segment);
  const isCloudKitchen = restaurant?.segment === 'cloud_kitchen';
  const [showCustomization, setShowCustomization] = useState(isCafeOrQsr);
  const [showVisibility, setShowVisibility] = useState(false);
  const [showKitchen, setShowKitchen] = useState(isRestroLike || isCloudKitchen);

  const isAcceptableCsvFile = (file) =>
    file && file.type && (file.type === 'text/csv' || file.type === 'text/plain' || file.name?.toLowerCase().endsWith('.csv') || file.name?.toLowerCase().endsWith('.txt'));

  const setFileFromInput = (file) => {
    if (!file) {
      setImportFile(null);
      return;
    }
    if (isAcceptableCsvFile(file)) setImportFile(file);
    else setError('Please choose a CSV or text file.');
  };

  const handleImportDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('Files')) setImportDropActive(true);
  };

  const handleImportDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget)) setImportDropActive(false);
  };

  const handleImportDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setImportDropActive(false);
    const file = e.dataTransfer.files?.[0];
    if (isAcceptableCsvFile(file)) {
      setError('');
      setImportFile(file);
    } else if (file) setError('Please drop a CSV or .txt file.');
  };

  const fetchCategories = () => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/menu/categories`).then(({ data }) => setCategories(data)).catch(() => {});
  };

  const fetchItems = () => {
    if (!restaurantId) return;
    const params = new URLSearchParams();
    if (categoryFilter) params.set('category', categoryFilter);
    if (availabilityFilter) params.set('isAvailable', availabilityFilter);
    if (vegFilter) params.set('isVeg', vegFilter);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    axios
      .get(`/restaurants/${restaurantId}/menu/items?${params.toString()}`)
      .then(({ data }) => setItems(data))
      .catch(() => setError('Failed to load menu'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchCategories();
  }, [restaurantId]);

  useEffect(() => {
    if (!restaurantId || !canInventory) {
      setPreparations([]);
      return;
    }
    axios
      .get(`/restaurants/${restaurantId}/inventory/preparations`)
      .then(({ data }) => setPreparations(Array.isArray(data) ? data : []))
      .catch(() => setPreparations([]));
  }, [restaurantId, canInventory]);

  useEffect(() => {
    setLoading(true);
    fetchItems();
  }, [restaurantId, categoryFilter, availabilityFilter, vegFilter, searchQuery]);

  const socket = useSocket();
  useEffect(() => {
    if (!socket) return;
    const handler = () => fetchItems();
    socket.on('menu:availability_changed', handler);
    return () => { socket.off('menu:availability_changed', handler); };
  }, [socket, restaurantId, categoryFilter, availabilityFilter, vegFilter, searchQuery]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const close = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [moreMenuOpen]);

  useEffect(() => () => {
    if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
  }, []);

  const pwaBaseUrl = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '');
  const previewMenuUrl = restaurantId ? `${pwaBaseUrl}/r/${restaurantId}/menu-preview` : null;

  const resetForm = () => {
    setForm({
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
      zonePricingMode: 'inherit',
      itemZonePriceAc: '',
    });
    setEditingId(null);
    setShowForm(false);
  };

  const usePriceVariants = form.priceVariants.length > 0;
  const applyVariantTemplate = (templateId) => {
    const t = orderedTemplates.find((x) => x.id === templateId);
    if (!t) return;
    setForm((p) => ({
      ...p,
      variantType: t.variantType,
      priceVariants: t.variants.length
        ? t.variants.map((v) => ({ key: v.key, label: v.label, price: '', zonePriceAc: '' }))
        : p.priceVariants.length ? p.priceVariants : [{ key: 'default', label: 'Default', price: '', zonePriceAc: '' }],
    }));
  };
  const addPriceVariant = () => {
    setForm((p) => ({
      ...p,
      variantType: 'portion',
      priceVariants: [...p.priceVariants, { key: '', label: '', price: '', zonePriceAc: '' }],
    }));
  };
  const updatePriceVariant = (index, field, value) => {
    setForm((p) => {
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
    setForm((p) => ({ ...p, priceVariants: p.priceVariants.filter((_, i) => i !== index) }));
  };

  const downloadTemplate = () => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/csv-template`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'menu-import-template.csv';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => setError('Failed to download template'));
  };

  const handleImportSubmit = () => {
    if (!restaurantId || !importFile) {
      setError('Select a CSV file');
      return;
    }
    setError('');
    setImporting(true);
    setImportResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const csv = reader.result;
      axios
        .post(`/restaurants/${restaurantId}/menu/import-csv`, { csv, mode: importMode })
        .then(({ data }) => {
          setImportResult(data);
          fetchCategories();
          fetchItems();
          setImportFile(null);
        })
        .catch((err) => setError(err.response?.data?.error || 'Import failed'))
        .finally(() => setImporting(false));
    };
    reader.readAsText(importFile);
  };

  const handleSyncZomato = () => {
    if (!restaurantId) return;
    setZomatoSyncMessage(null);
    axios
      .post(`/restaurants/${restaurantId}/menu/sync-zomato`)
      .then(() => setZomatoSyncMessage('Sync completed.'))
      .catch((err) => setZomatoSyncMessage(err.response?.data?.error || 'Sync not available. Use CSV import.'));
  };

  const handleImageUpload = (e) => {
    const file = e.target?.files?.[0];
    e.target.value = ''; // allow re-selecting the same file after an error
    if (!file) return;
    // Clear, specific reasons up-front — don't silently drop the file.
    if (file.type && !file.type.startsWith('image/')) {
      setError(`That file is not an image (${file.type}). Please choose an image file.`);
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError(`Image is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed is 8 MB.`);
      return;
    }
    setError('');
    setUploadingImage(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setError('Could not read that file. Please try a different image.');
      setUploadingImage(false);
    };
    reader.onload = () => {
      const dataUrl = reader.result;
      axios
        .post('/public/upload-photo', { image: dataUrl })
        .then(({ data }) => setForm((p) => ({ ...p, imageUrl: data.url || '' })))
        // Surface the server's specific reason (too large / not an image / corrupt …).
        .catch((err) => setError(err.response?.data?.error || 'Image upload failed. Please try again.'))
        .finally(() => setUploadingImage(false));
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    let price = Number(form.price) || 0;
    let priceVariants = undefined;
    const zonePricingMode = form.zonePricingMode || 'inherit';
    if (usePriceVariants && form.priceVariants.length > 0) {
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
      // Zone pricing fields
      zonePricingMode,
      zonePrices: itemZonePrices,
      itemZonePriceAc: undefined, // strip local form field from API payload
    };
    if (canFixedCombo && form.isCombo) {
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
        .patch(`/restaurants/${restaurantId}/menu/items/${editingId}`, payload)
        .then(() => { fetchCategories(); fetchItems(); resetForm(); })
        .catch((err) => setError(err.response?.data?.error || 'Update failed'));
    } else {
      axios
        .post(`/restaurants/${restaurantId}/menu/items`, payload)
        .then(() => { fetchCategories(); fetchItems(); resetForm(); })
        .catch((err) => setError(err.response?.data?.error || 'Create failed'));
    }
  };

  const handleToggleAvailable = (item) => {
    axios
      .post(`/restaurants/${restaurantId}/menu/items/${item._id}/availability`, {
        available: !item.isAvailable,
      })
      .then(() => { fetchCategories(); fetchItems(); })
      .catch(() => setError('Update failed'));
  };

  const handleResetAvailability = (item) => {
    axios
      .post(`/restaurants/${restaurantId}/menu/items/${item._id}/availability/reset`)
      .then(() => { fetchCategories(); fetchItems(); })
      .catch(() => setError('Reset failed'));
  };

  const handleToggleTodaysSpecial = (item) => {
    const next = !item.isTodaysSpecial;
    // Optimistic update
    setItems((prev) => prev.map((i) => i._id === item._id ? { ...i, isTodaysSpecial: next } : i));
    axios
      .patch(`/restaurants/${restaurantId}/menu/items/${item._id}`, { isTodaysSpecial: next })
      .then(() => { fetchItems(); })
      .catch(() => {
        // Roll back optimistic update
        setItems((prev) => prev.map((i) => i._id === item._id ? { ...i, isTodaysSpecial: item.isTodaysSpecial } : i));
        setError('Update failed');
      });
  };

  const handleDelete = (itemId) => {
    if (deleteConfirmId !== itemId) {
      setDeleteConfirmId(itemId);
      if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
      deleteConfirmTimerRef.current = setTimeout(() => setDeleteConfirmId(null), 3000);
      return;
    }
    if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
    setDeleteConfirmId(null);
    axios
      .delete(`/restaurants/${restaurantId}/menu/items/${itemId}`)
      .then(() => { fetchCategories(); fetchItems(); })
      .catch(() => setError('Delete failed'));
  };

  const handleDuplicate = (item) => {
    setForm({
      category: item.category,
      name: `${item.name} (copy)`,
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
      tasteProfile: item.tasteProfile || '',
      unavailableReason: '',
      isTodaysSpecial: item.isTodaysSpecial === true,
      isChefSpecial: item.isChefSpecial === true,
      isManualBestseller: item.isManualBestseller === true,
      isLimitedTime: item.isLimitedTime === true,
      limitedUntil: item.limitedUntil ? (typeof item.limitedUntil === 'string' ? item.limitedUntil.slice(0, 10) : new Date(item.limitedUntil).toISOString().slice(0, 10)) : '',
      modifierGroups: Array.isArray(item.modifierGroups) && item.modifierGroups.length > 0
        ? item.modifierGroups.map((g) => ({
            id: g.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: g.name || '',
            required: !!g.required,
            min: g.min ?? 0,
            max: g.max ?? 1,
            options: (g.options || []).map((o) => ({
              id: o.id || `opt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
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
    });
    setEditingId(null);
    setShowForm(true);
    setShowCustomization(true);
    setShowVisibility(true);
    setShowKitchen(true);
  };

  const startEdit = (item) => {
    setForm({
      category: item.category,
      name: item.name,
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
      tasteProfile: item.tasteProfile || '',
      unavailableReason: item.unavailableReason || '',
      isTodaysSpecial: item.isTodaysSpecial === true,
      isChefSpecial: item.isChefSpecial === true,
      isManualBestseller: item.isManualBestseller === true,
      isLimitedTime: item.isLimitedTime === true,
      limitedUntil: item.limitedUntil ? (typeof item.limitedUntil === 'string' ? item.limitedUntil.slice(0, 10) : new Date(item.limitedUntil).toISOString().slice(0, 10)) : '',
      modifierGroups: Array.isArray(item.modifierGroups) && item.modifierGroups.length > 0
        ? item.modifierGroups.map((g) => ({
            id: g.id || '',
            name: g.name || '',
            required: !!g.required,
            min: g.min ?? 0,
            max: g.max ?? 1,
            options: (g.options || []).map((o) => ({
              id: o.id || '',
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
    });
    setEditingId(item._id);
    setShowForm(true);
    setShowCustomization(true);
    setShowVisibility(true);
    setShowKitchen(true);
  };

  const handleBulkApplyVariants = async () => {
    const t = orderedTemplates.find((x) => x.id === bulkTemplateId);
    if (!t || t.variants.length === 0 || !bulkCategory || !restaurantId) return;
    setBulkApplying(true);
    setError('');
    const toUpdate = items.filter((i) => i.category === bulkCategory);
    try {
      for (const item of toUpdate) {
        const priceVariants = t.variants.map((v, idx) => ({
          key: v.key,
          label: v.label,
          price: idx === 0 ? (item.price ?? 0) : 0,
        }));
        await axios.patch(`/restaurants/${restaurantId}/menu/items/${item._id}`, {
          variantType: t.variantType,
          priceVariants,
          price: priceVariants[0].price,
        });
      }
      setShowBulkApply(false);
      setBulkTemplateId('');
      setBulkCategory('');
      fetchItems();
    } catch (err) {
      setError(err.response?.data?.error || 'Bulk apply failed');
    } finally {
      setBulkApplying(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Menu"
        description="Manage your menu items."
        actions={
          !showForm ? (
            <div className="flex flex-wrap items-center gap-2">
              {previewMenuUrl && (
                <a
                  href={previewMenuUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Preview menu
                </a>
              )}
              <div ref={moreMenuRef} className="relative">
                <Button variant="secondary" size="sm" onClick={() => setMoreMenuOpen((v) => !v)}>
                  More ▾
                </Button>
                {moreMenuOpen && (
                  <div className="absolute right-0 z-10 mt-1 w-56 rounded-lg border border-gray-200 bg-white shadow-lg">
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                      onClick={() => { setMoreMenuOpen(false); downloadTemplate(); }}
                    >
                      Download CSV template
                    </button>
                    {canImportCsv && (
                      <button
                        type="button"
                        className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                        onClick={() => { setMoreMenuOpen(false); setShowImport(true); setImportResult(null); setImportFile(null); }}
                      >
                        Import CSV
                      </button>
                    )}
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                      onClick={() => { setMoreMenuOpen(false); setShowBulkApply(true); }}
                    >
                      Apply variants to category
                    </button>
                  </div>
                )}
              </div>
              <Button onClick={() => setShowForm(true)}>Add item</Button>
            </div>
          ) : null
        }
      />

      {wizardVendor && restaurant?._id && (
        <ItemMappingWizard
          restaurantId={restaurant._id}
          vendor={wizardVendor}
          onClose={() => setWizardVendor(null)}
        />
      )}

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      {!showImport && !loading && items.length === 0 && (
        <div className="mb-6 rounded-xl border border-primary-100 bg-primary-50/50 p-4">
          <h3 className="text-sm font-semibold text-gray-900">Import / Zomato</h3>
          {restaurant?.settings?.previousSystem && restaurant.settings.previousSystem !== 'none' && (
            <p className="mb-2 mt-2 text-sm text-gray-700">
              You&apos;re switching from {restaurant.settings.previousSystem === 'petpooja' ? 'Petpooja' : restaurant.settings.previousSystem === 'posist' ? 'POSist' : restaurant.settings.previousSystem === 'zomato' ? 'Zomato' : restaurant.settings.previousSystem === 'dotpe' ? 'DotPe' : 'Excel/Sheets'} — download our template and follow the guide below.
            </p>
          )}
          <p className="mb-3 mt-2 text-sm text-gray-600">
            Zomato doesn&apos;t offer a direct menu CSV download. You can (1) Use our CSV template and fill from your Zomato listing manually, or (2) Use any export tool that outputs name, category, price, veg/non-veg, then import here.
          </p>
          <p className="mb-2 text-sm text-gray-600">Switching from Petpooja, POSist, or Excel? See our guides below.</p>
          <div className="mb-3 flex flex-wrap gap-2">
            <Link to="/help/switch-from-petpooja" className="text-sm font-medium text-primary-600 hover:underline">Switch from Petpooja</Link>
            <span className="text-gray-400">·</span>
            <Link to="/help/switch-from-posist" className="text-sm font-medium text-primary-600 hover:underline">Switch from POSist</Link>
            <span className="text-gray-400">·</span>
            <Link to="/help/switch-from-zomato" className="text-sm font-medium text-primary-600 hover:underline">Switch from Zomato</Link>
            <span className="text-gray-400">·</span>
            <Link to="/help/import-from-excel" className="text-sm font-medium text-primary-600 hover:underline">Import from Excel</Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={downloadTemplate}>Download CSV template</Button>
            {canImportCsv && (
              <Button variant="secondary" size="sm" onClick={() => { setShowImport(true); setImportResult(null); setImportFile(null); setZomatoSyncMessage(null); }}>Import CSV</Button>
            )}
            <Button variant="secondary" size="sm" onClick={handleSyncZomato}>Sync from Zomato</Button>
            {zomatoSyncMessage && <span className="text-sm text-gray-600">{zomatoSyncMessage}</span>}
          </div>
        </div>
      )}

      {showImport && (
        <Card className="mb-6">
          <h3 className="mb-2 text-lg font-semibold text-gray-900">Import from CSV</h3>
          <p className="mb-4 text-sm text-gray-500">
            Zomato doesn&apos;t provide a direct menu CSV export. Use our template and fill from your menu or any source.
          </p>
          <div className="mb-4 flex flex-wrap items-start gap-6">
            <div className="shrink-0">
              <input
                ref={csvFileInputRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={(e) => setFileFromInput(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <div
                role="button"
                tabIndex={0}
                onClick={() => csvFileInputRef.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); csvFileInputRef.current?.click(); } }}
                onDragOver={handleImportDragOver}
                onDragLeave={handleImportDragLeave}
                onDrop={handleImportDrop}
                className={`flex min-w-[200px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-8 py-6 text-center transition focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${
                  importDropActive
                    ? 'border-primary-500 bg-primary-100'
                    : 'border-gray-300 bg-surface-50 hover:border-primary-400 hover:bg-primary-50/30'
                }`}
              >
                <span className={`rounded-full p-3 ${importDropActive ? 'bg-primary-200 text-primary-700' : 'bg-gray-200 text-gray-500'}`}>
                  <IconDocument />
                </span>
                <span className="text-sm font-medium text-gray-700">
                  {importFile ? importFile.name : importDropActive ? 'Drop CSV here' : 'Choose or drop CSV file'}
                </span>
                <span className="text-xs text-gray-500">
                  {importFile ? 'Click to change' : '.csv or .txt'}
                </span>
              </div>
              {importFile && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 text-gray-500"
                  onClick={() => {
                    setImportFile(null);
                    if (csvFileInputRef.current) csvFileInputRef.current.value = '';
                  }}
                >
                  Clear file
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input type="radio" name="importMode" checked={importMode === 'merge'} onChange={() => setImportMode('merge')} className="rounded border-gray-300" />
                Merge (update existing by name+category)
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="importMode" checked={importMode === 'replace'} onChange={() => setImportMode('replace')} className="rounded border-gray-300" />
                Replace (delete all, then import)
              </label>
            </div>
            <Button onClick={handleImportSubmit} disabled={!importFile || importing} loading={importing}>
              Import
            </Button>
            <Button variant="ghost" size="sm" onClick={() => { setShowImport(false); setImportResult(null); }}>Close</Button>
          </div>
          {importResult && (
            <div className="rounded-lg border border-gray-200 bg-surface-50 p-3 text-sm">
              <p className="font-medium text-gray-900">Result: {importResult.created} created, {importResult.updated} updated.</p>
              {importResult.errors?.length > 0 && (
                <div>
                  <p className="mt-1 text-danger-600">{importResult.errors.length} row(s) had errors:</p>
                  <ul className="mt-1 list-inside list-disc text-gray-700">
                    {importResult.errors.slice(0, 10).map((e, i) => (
                      <li key={i}>Row {e.row}: {e.message}</li>
                    ))}
                    {importResult.errors.length > 10 && <li>… and {importResult.errors.length - 10} more</li>}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {showBulkApply && (
        <Card className="mb-6">
          <h3 className="mb-2 text-lg font-semibold text-gray-900">Apply variant template to category</h3>
          <p className="mb-4 text-sm text-gray-500">Set variant structure (keys/labels) for all items in a category. You can then edit each item to set prices.</p>
          <div className="mb-4 flex flex-wrap gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">Template</label>
              <select
                value={bulkTemplateId}
                onChange={(e) => setBulkTemplateId(e.target.value)}
                className="rounded border border-gray-300 px-3 py-2 text-sm"
              >
                <option value="">Select template…</option>
                {orderedTemplates.filter((t) => t.id !== 'custom' && t.variants.length > 0).map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">Category</label>
              <select
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
                className="rounded border border-gray-300 px-3 py-2 text-sm"
              >
                <option value="">Select category…</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <Button onClick={handleBulkApplyVariants} disabled={!bulkTemplateId || !bulkCategory || bulkApplying} loading={bulkApplying}>
              Apply to {items.filter((i) => i.category === bulkCategory).length} items
            </Button>
            <Button variant="ghost" size="sm" onClick={() => { setShowBulkApply(false); setBulkTemplateId(''); setBulkCategory(''); }}>Cancel</Button>
          </div>
        </Card>
      )}

      {loading ? (
        <div className="space-y-4 mb-6">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : showForm ? (
      <Card className="mb-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Section 1 — Essentials */}
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Category</label>
              <input
                list="category-list"
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                placeholder={isCafe ? 'Select or type e.g. Coffee, Snacks' : isCloudKitchen ? 'Select or type e.g. Combos, Sides' : 'Select or type e.g. Starters'}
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
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              required
            />
            <Input
              label="Description"
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Brief description for customers and AI suggestions"
            />
            {/* Base price (always shown) */}
            <Input
              type="number"
              step="0.01"
              label="Base price (₹)"
              value={form.price}
              onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              required={!usePriceVariants}
            />

            {/* Price by size — compact optional box */}
            <div className="rounded-xl border border-gray-200 bg-surface-50 p-3">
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
                    onChange={() => {
                      if (usePriceVariants) {
                        setForm((p) => ({ ...p, priceVariants: [], variantType: '' }));
                      } else {
                        addPriceVariant();
                      }
                    }}
                    className="rounded border-gray-300"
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
                  {[['inherit', 'Auto'], ['explicit', 'Custom'], ['none', 'None']].map(([mode, label], idx) => (
                    <button
                      key={mode}
                      type="button"
                      aria-label={`AC pricing ${label}`}
                      aria-pressed={form.zonePricingMode === mode}
                      onClick={() => setForm((p) => ({ ...p, zonePricingMode: mode }))}
                      className={`px-3 py-1.5 transition-colors ${
                        form.zonePricingMode === mode
                          ? 'bg-primary-500 text-white'
                          : 'text-gray-600 hover:bg-primary-50 hover:text-primary-700'
                      }${idx > 0 ? ' border-l border-gray-300' : ''}`}
                    >
                      {label}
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
                    onChange={(e) => setForm((p) => ({ ...p, itemZonePriceAc: e.target.value }))}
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

            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Image</label>
              <div className="flex items-center gap-3">
                {uploadingImage ? (
                  <Skeleton className="h-20 w-20 shrink-0 rounded-lg" />
                ) : form.imageUrl ? (
                  <div className="flex items-center gap-2">
                    <img src={form.imageUrl} alt="" className="h-20 w-20 rounded-lg border border-gray-200 object-cover" />
                    <Button type="button" variant="ghost" size="sm" onClick={() => setForm((p) => ({ ...p, imageUrl: '' }))}>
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
                  accept="image/*"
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
                onChange={(e) => setForm((p) => ({ ...p, isVeg: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Vegetarian</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isJain}
                onChange={(e) => setForm((p) => ({ ...p, isJain: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Jain</span>
                <span className="text-xs text-gray-500">(no onion, garlic)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isVegan}
                onChange={(e) => setForm((p) => ({ ...p, isVegan: e.target.checked }))}
                className="rounded border-gray-300"
              />
                <span className="text-sm font-medium text-gray-700">Vegan</span>
                <span className="text-xs text-gray-500">(no dairy, eggs)</span>
              </label>
            </div>

            {canFixedCombo && (
              <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-4 space-y-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!!form.isCombo}
                    onChange={(e) =>
                      setForm((p) => ({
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
                            setForm((p) => ({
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
                            setForm((p) => ({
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
                            setForm((p) => ({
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
                        setForm((p) => ({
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
                {/* Add-ons & choices — AddonsEditor (Task 3) */}
                <AddonsEditor
                  value={form.modifierGroups || []}
                  onChange={(g) => setForm((p) => ({ ...p, modifierGroups: g }))}
                  preparations={preparations}
                />
                {/* Spice level */}
                <div>
                  <label className="mb-1 block text-sm font-medium text-gray-700">Spice level</label>
                  <select
                    value={form.spiceLevel}
                    onChange={(e) => setForm((p) => ({ ...p, spiceLevel: e.target.value }))}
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
                      onChange={(e) => setForm((p) => ({ ...p, isTodaysSpecial: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">{labels.todaysSpecial}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isChefSpecial}
                      onChange={(e) => setForm((p) => ({ ...p, isChefSpecial: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">{labels.chefSpecial}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isLimitedTime}
                      onChange={(e) => setForm((p) => ({ ...p, isLimitedTime: e.target.checked }))}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700">Limited time</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!form.isManualBestseller}
                      onChange={(e) => setForm((p) => ({ ...p, isManualBestseller: e.target.checked }))}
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
                      onChange={(e) => setForm((p) => ({ ...p, limitedUntil: e.target.value }))}
                      className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                    <p className="mt-1 text-xs text-gray-500">Item will be hidden from menu after this date.</p>
                  </div>
                )}
            <Input
              type="number"
                  label="Sort order"
                  value={form.sortOrder}
                  onChange={(e) => setForm((p) => ({ ...p, sortOrder: e.target.value }))}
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
                                setForm((p) => ({ ...p, availableInSlots: [...current, slot.id] }));
                              } else {
                                setForm((p) => ({ ...p, availableInSlots: current.filter((id) => id !== slot.id) }));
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
              onChange={(e) => setForm((p) => ({ ...p, prepTime: e.target.value }))}
            />
                  <div>
                    <label className="mb-1 block text-sm font-medium text-gray-700">{labels.course}</label>
                    <select
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                      value={form.courseOrder}
                      onChange={(e) => setForm((p) => ({ ...p, courseOrder: Number(e.target.value) }))}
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
                      onChange={(e) => setForm((p) => ({ ...p, stationName: e.target.value }))}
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
                      onChange={(e) => setForm((p) => ({ ...p, stockTrackingEnabled: e.target.checked }))}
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
                        onChange={(e) => setForm((p) => ({ ...p, dailyStock: e.target.value }))}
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
                  onChange={(e) => setForm((p) => ({ ...p, ingredients: e.target.value }))}
                  placeholder="e.g. Paneer, tomatoes, spices"
                />
                <Input
                  label="Allergens (optional, comma-separated)"
                  value={form.allergens}
                  onChange={(e) => setForm((p) => ({ ...p, allergens: e.target.value }))}
                  placeholder="e.g. Dairy, Nuts"
                />
                <Input
                  label="Taste profile (optional)"
                  value={form.tasteProfile}
                  onChange={(e) => setForm((p) => ({ ...p, tasteProfile: e.target.value }))}
                  placeholder="e.g. Creamy, mild, smoky"
                />
                {editingId && (
                  <Input
                    label="Unavailable reason (optional)"
                    value={form.unavailableReason}
                    onChange={(e) => setForm((p) => ({ ...p, unavailableReason: e.target.value }))}
                    placeholder="e.g. Sold out, Not today"
                    maxLength={100}
                  />
                )}
              </div>
            )}

            <div className="sticky bottom-0 -mx-6 -mb-6 flex gap-2 border-t border-gray-200 bg-white/95 px-6 py-3 backdrop-blur">
              <Button type="submit">{editingId ? 'Save' : 'Add'}</Button>
              <Button type="button" variant="secondary" onClick={resetForm}>Cancel</Button>
            </div>
          </form>
      </Card>
      ) : null}

      {!loading && items.length === 0 && !showForm && (
        <EmptyState
          icon={<IconMenu />}
          title="No menu items yet"
          description="Add your first item or adjust filters."
          action={<Button onClick={() => setShowForm(true)}>Add item</Button>}
        />
      )}

      {!loading && items.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            >
              <option value="">All categories</option>
              {(categories.length ? categories : [...new Set(items.map((i) => i.category))].filter(Boolean).sort()).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            >
              <option value="">All</option>
              <option value="true">Available</option>
              <option value="false">Unavailable</option>
            </select>
            <select
              value={vegFilter}
              onChange={(e) => setVegFilter(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            >
              <option value="">All</option>
              <option value="true">Veg</option>
              <option value="false">Non-veg</option>
            </select>
            <input
              type="search"
              placeholder="Search name or description..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm min-w-[200px] focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            />
          </div>
          <Card padding="none">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-surface-50">
                    <th className="px-4 py-3 font-medium text-gray-600">Image</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Item</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Price</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Tags</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Stock</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Status</th>
                    <th className="px-4 py-3 font-medium text-gray-600">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item._id} className="border-b border-gray-100 hover:bg-surface-50/50 transition">
                      <td className="px-4 py-3">
                        {item.imageUrl ? (
                          <img src={item.imageUrl} alt="" className="h-10 w-10 rounded object-cover" />
                        ) : (
                          <div className="h-10 w-10 rounded bg-gray-200" />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="font-medium text-gray-900">{item.name}</span>
                          <span className="text-xs text-gray-500">{item.category}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium text-gray-700">
                        {item.priceVariants?.length > 0
                          ? item.priceVariants.map((v) => `₹${v.price} (${v.label})`).join(' / ')
                          : `₹${item.price}`}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {item.isVeg !== false ? <Badge variant="success">Veg</Badge> : <Badge variant="neutral">Non-veg</Badge>}
                          {item.isTodaysSpecial && <Badge variant="warning">{labels.todaysSpecial}</Badge>}
                          {item.isChefSpecial && <Badge variant="info">{labels.chefSpecial}</Badge>}
                          {item.isLimitedTime && (
                            <Badge variant="secondary">
                              LTO{item.limitedUntil ? ` until ${new Date(item.limitedUntil).toLocaleDateString()}` : ''}
                            </Badge>
                          )}
                          {item.isManualBestseller && <Badge variant="neutral">Bestseller</Badge>}
                          {item.spiceLevel && item.spiceLevel !== 'none' && <Badge variant="neutral">{item.spiceLevel}</Badge>}
                          <button
                            type="button"
                            aria-label="Toggle today's special"
                            aria-pressed={!!item.isTodaysSpecial}
                            onClick={() => handleToggleTodaysSpecial(item)}
                            title={item.isTodaysSpecial ? `Remove ${labels.todaysSpecial}` : `Mark as ${labels.todaysSpecial}`}
                            className={`inline-flex items-center justify-center rounded p-1 transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-1 ${
                              item.isTodaysSpecial
                                ? 'text-amber-500 hover:text-amber-600 hover:bg-amber-50'
                                : 'text-gray-300 hover:text-amber-400 hover:bg-amber-50'
                            }`}
                            style={{ minWidth: 28, minHeight: 28 }}
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill={item.isTodaysSpecial ? 'currentColor' : 'none'}
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {item.stockTrackingEnabled ? (
                          <span className={`text-xs font-medium ${item.stockRemaining <= 0 ? 'text-red-600' : item.stockRemaining < 5 ? 'text-amber-600' : 'text-gray-600'}`}>
                            {item.stockRemaining <= 0 ? 'SOLD OUT' : `${item.stockRemaining}/${item.dailyStock}`}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1">
                            <Badge variant={item.isAvailable ? 'success' : 'danger'}>{item.isAvailable ? 'Available' : 'Off'}</Badge>
                            <Badge variant={item.availabilityMode === 'manual' ? 'warning' : 'neutral'}>
                              {item.availabilityMode === 'manual' ? 'Manual' : 'Auto'}
                            </Badge>
                          </div>
                        {!item.isAvailable && item.unavailableReason && (
                            <span className="text-xs text-gray-500 truncate max-w-[120px]" title={item.unavailableReason}>{item.unavailableReason}</span>
                        )}
                          <div className="flex gap-1">
                            <Button variant="ghost" size="sm" className="h-6 w-auto self-start px-1 text-xs" onClick={() => handleToggleAvailable(item)}>
                              {item.isAvailable ? 'Turn off' : 'Turn on'}
                            </Button>
                            {item.availabilityMode === 'manual' && (
                              <Button variant="ghost" size="sm" className="h-6 w-auto self-start px-1 text-xs" onClick={() => handleResetAvailability(item)} title="Resume stock-based availability">
                                Reset
                              </Button>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Button variant="secondary" size="sm" onClick={() => startEdit(item)}>Edit</Button>
                          <Button variant="ghost" size="sm" onClick={() => handleDuplicate(item)}>Duplicate</Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className={deleteConfirmId === item._id ? 'bg-danger-100 text-danger-700 hover:bg-danger-200' : 'text-danger-600 hover:bg-danger-50'}
                            onClick={() => handleDelete(item._id)}
                          >
                            {deleteConfirmId === item._id ? 'Confirm?' : 'Delete'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
