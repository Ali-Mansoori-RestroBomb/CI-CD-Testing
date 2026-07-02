import { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { hasPlanFeature } from '../../config/plans.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconMenu, IconDocument } from '../../components/icons/index.jsx';
import { getLabels } from '../../utils/labels.js';
import ItemMappingWizard from '../../components/aggregator/ItemMappingWizard.jsx';
import MenuToolbar from '../../components/menu/MenuToolbar.jsx';
import CategorySection from '../../components/menu/CategorySection.jsx';
import MenuItemDrawer from '../../components/menu/MenuItemDrawer.jsx';

// Variant templates are retained here because the Bulk-apply card / handler below
// still uses them. The add/edit form's copy of these now lives in MenuItemDrawer.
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
  const [wizardVendor, setWizardVendor] = useState(null);
  const canInventory = restaurant && hasPlanFeature(restaurant, 'inventory');
  const canFixedCombo = restaurant?.segment === 'qsr' && hasPlanFeature(restaurant, 'fixedCombos');
  const [preparations, setPreparations] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  const [drawer, setDrawer] = useState({ open: false, mode: 'create', item: null });
  const [collapsed, setCollapsed] = useState(() => new Set());
  const deleteConfirmTimerRef = useRef(null);
  const csvFileInputRef = useRef(null);
  const isRestroLike = ['restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'].includes(restaurant?.segment);
  const isCafeOrQsr = ['cafe', 'qsr'].includes(restaurant?.segment);
  const isCloudKitchen = restaurant?.segment === 'cloud_kitchen';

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

  useEffect(() => () => {
    if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
  }, []);

  const pwaBaseUrl = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '');
  const previewMenuUrl = restaurantId ? `${pwaBaseUrl}/r/${restaurantId}/menu-preview` : null;

  const grouped = useMemo(() => {
    const map = new Map();
    for (const it of items) {
      const key = it.category || 'Uncategorised';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(it);
    }
    return Array.from(map.entries()); // preserves server order (first-seen)
  }, [items]);

  const toggleCollapse = (cat) => setCollapsed((s) => {
    const n = new Set(s);
    if (n.has(cat)) n.delete(cat); else n.add(cat);
    return n;
  });
  const expandAll = () => setCollapsed(new Set());
  const collapseAll = () => setCollapsed(new Set(grouped.map(([c]) => c)));

  const openCreate = () => setDrawer({ open: true, mode: 'create', item: null });
  const openEdit = (item) => setDrawer({ open: true, mode: 'edit', item });
  const openDuplicate = (item) => setDrawer({ open: true, mode: 'create', item });
  const closeDrawer = () => setDrawer((d) => ({ ...d, open: false }));
  const onSaved = () => { fetchCategories(); fetchItems(); closeDrawer(); };

  const hasActiveFilter = Boolean(categoryFilter || availabilityFilter || vegFilter || searchQuery.trim());
  const clearFilters = () => {
    setCategoryFilter('');
    setAvailabilityFilter('');
    setVegFilter('');
    setSearchQuery('');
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

  const cardProps = {
    labels,
    deleteConfirmId,
    onEdit: openEdit,
    onDuplicate: openDuplicate,
    onDelete: handleDelete,
    onToggle: handleToggleAvailable,
    onReset: handleResetAvailability,
  };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Menu"
        description="Manage your menu items."
        actions={
          previewMenuUrl ? (
            <a
              href={previewMenuUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Preview menu
            </a>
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

      {!showImport && !loading && items.length === 0 && !hasActiveFilter && (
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

      <MenuToolbar
        filters={{ category: categoryFilter, availability: availabilityFilter, veg: vegFilter, search: searchQuery }}
        onFilterChange={(k, v) => ({
          category: setCategoryFilter,
          availability: setAvailabilityFilter,
          veg: setVegFilter,
          search: setSearchQuery,
        }[k](v))}
        categories={categories.length ? categories : [...new Set(items.map((i) => i.category))].filter(Boolean).sort()}
        onAdd={openCreate}
        onImport={() => { setShowImport(true); setImportResult(null); setImportFile(null); setZomatoSyncMessage(null); }}
        onDownloadTemplate={downloadTemplate}
        onBulkVariants={() => setShowBulkApply(true)}
        canImportCsv={canImportCsv}
        onExpandAll={expandAll}
        onCollapseAll={collapseAll}
      />

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 && !hasActiveFilter ? (
        <EmptyState
          icon={<IconMenu />}
          title="No menu items yet"
          description="Add your first item to get started."
          action={<Button onClick={openCreate}>Add item</Button>}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<IconMenu />}
          title="No items match"
          description="No items match your current filters."
          action={<Button variant="secondary" onClick={clearFilters}>Clear filters</Button>}
        />
      ) : (
        grouped.map(([category, catItems]) => (
          <CategorySection
            key={category}
            category={category}
            items={catItems}
            collapsed={collapsed.has(category)}
            onToggleCollapse={toggleCollapse}
            cardProps={cardProps}
          />
        ))
      )}

      <MenuItemDrawer
        open={drawer.open}
        mode={drawer.mode}
        item={drawer.item}
        restaurant={restaurant}
        categories={categories}
        items={items}
        preparations={preparations}
        labels={labels}
        flags={{ isCafe, isCafeOrQsr, isRestroLike, isCloudKitchen, canInventory, canFixedCombo }}
        onClose={closeDrawer}
        onSaved={onSaved}
      />
    </div>
  );
}
