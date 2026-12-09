import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Card from '../../components/ui/Card.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import StatCard from '../../components/ui/StatCard.jsx';
import InventoryAlertBanner from '../../components/owner/InventoryAlertBanner.jsx';
import ChotuStrip from '../../components/chotu/ChotuStrip.jsx';
import DailyStockTab from './DailyStockTab.jsx';

const TABS = [
  { key: 'daily-stock', label: 'Daily Stock' },
  { key: 'dashboard', label: 'Stock Overview' },
  { key: 'ingredients', label: 'Ingredients' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'recipes', label: 'Recipes' },
  { key: 'preparations', label: 'Preparations' },
  { key: 'stock-report', label: 'Stock report' },
  { key: 'stock-take', label: 'Stock take' },
  { key: 'purchase-orders', label: 'Purchase Orders' },
  { key: 'waste', label: 'Waste Log' },
];

const INGREDIENT_CATEGORIES = ['Dairy', 'Produce', 'Vegetable', 'Dry Goods', 'Beverages', 'Meat', 'Spices', 'Oils', 'Bakery', 'Other'];
const UNITS = ['kg', 'g', 'litre', 'ml', 'piece', 'dozen', 'bunch', 'pack'];
const WASTE_REASONS = [
  { value: 'spoilage', label: 'Spoilage' },
  { value: 'cooking_error', label: 'Cooking Error' },
  { value: 'over_portion', label: 'Over Portion' },
  { value: 'breakage', label: 'Breakage' },
  { value: 'expired', label: 'Expired' },
  { value: 'other', label: 'Other' },
];

/** Hide native number spinners; keeps type="number" for mobile keyboards and parsing. */
const INVENTORY_NUM_INPUT_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

function InventoryFormDrawer({ open, onClose, title, subtitle, children }) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30" aria-hidden onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-form-drawer-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 py-3">
          <div className="min-w-0 pr-2">
            <h2 id="inventory-form-drawer-title" className="text-base font-semibold text-gray-900">
              {title}
            </h2>
            {subtitle ? <p className="mt-0.5 text-sm text-gray-600">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="shrink-0 rounded-lg p-1 text-gray-500 hover:bg-gray-100"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </>
  );
}

export function InventoryOfferSuggestions({ restaurantId }) {
  const [offers, setOffers] = useState([]);
  const [activatingKey, setActivatingKey] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/brain/offer-suggestions`)
      .then((r) => {
        const all = r.data?.suggestions ?? (Array.isArray(r.data) ? r.data : []);
        setOffers(all);
      })
      .catch(() => setOffers([]));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  // BUG-020: this used to end `catch { /* silent */ }` — a failed activation
  // (a validation error, a plan gate, anything the server said) reached no
  // one. The button just went back to "Activate" with zero explanation,
  // indistinguishable from having done nothing at all.
  const activate = async (s) => {
    const key = `${s.trigger}|${s.label}`;
    setActivatingKey(key);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/brain/offer-suggestions/activate`, {
        label: s.label,
        type: s.type,
        value: s.value,
        item_ids: s.item_ids || [],
        duration_minutes: s.duration_minutes ?? 240,
        trigger: s.trigger,
      });
      load();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not activate this offer. Please try again.');
    } finally {
      setActivatingKey(null);
    }
  };

  if (!offers.length) return null;

  return (
    <div className="mb-4 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3">
      <p className="text-sm font-semibold text-violet-900 mb-2">
        AI Offer Suggestions ({offers.length})
      </p>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <div className="space-y-2">
        {offers.map((s) => {
          const key = `${s.trigger}|${s.label}`;
          const hours = Math.round((s.duration_minutes || 240) / 60);
          return (
            <div key={key} className="flex items-center justify-between gap-3 rounded-lg bg-white border border-violet-100 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-gray-800">{s.label}</p>
                  {s.trigger_label && (
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                      s.urgency === 'high' ? 'bg-red-100 text-red-700' : s.urgency === 'medium' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                    }`}>{s.trigger_label}</span>
                  )}
                </div>
                <p className="text-xs text-gray-500">
                  {s.type === 'percentage' ? `${s.value}% off` : `₹${s.value} off`} · {hours}h window
                  {s.target_items?.length > 0 && ` · ${s.target_items.join(', ')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => activate(s)}
                disabled={activatingKey === key}
                className="shrink-0 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-60"
              >
                {activatingKey === key ? 'Activating...' : 'Activate'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function InventoryPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const [tab, setTab] = useState('daily-stock');

  if (restaurant && !hasPlanFeature(restaurant, 'inventory')) {
    return (
      <div>
        <PageHeader title="Inventory" subtitle="Manage stock, ingredients, suppliers, recipes, and purchase orders" />
        <Alert variant="info">Inventory management is available on Growth plans and above. Please upgrade to access this feature.</Alert>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Inventory" subtitle="Manage stock, ingredients, suppliers, recipes, and purchase orders" />
      <InventoryAlertBanner restaurantId={restaurantId} />
      <ChotuStrip screen="inventory" />
      <InventoryOfferSuggestions restaurantId={restaurantId} />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-gray-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`whitespace-nowrap px-4 py-2.5 text-sm font-medium transition ${tab === t.key ? 'border-b-2 border-primary-600 text-primary-600' : 'text-gray-500 hover:text-gray-700'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'daily-stock' && <DailyStockTab restaurantId={restaurantId} />}
      {tab === 'dashboard' && <StockDashboard restaurantId={restaurantId} />}
      {tab === 'ingredients' && <IngredientsTab restaurantId={restaurantId} restaurant={restaurant} />}
      {tab === 'suppliers' && <SuppliersTab restaurantId={restaurantId} />}
      {tab === 'recipes' && <RecipesTab restaurantId={restaurantId} />}
      {tab === 'preparations' && <PreparationsTab restaurantId={restaurantId} />}
      {tab === 'stock-report' && <StockReportTab restaurantId={restaurantId} />}
      {tab === 'stock-take' && <StockTakeTab restaurantId={restaurantId} />}
      {tab === 'purchase-orders' && <PurchaseOrdersTab restaurantId={restaurantId} />}
      {tab === 'waste' && <WasteTab restaurantId={restaurantId} />}
    </div>
  );
}

// ==================== Stock Dashboard ====================

export function StockDashboard({ restaurantId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/inventory/dashboard`)
      .then(({ data }) => setData(data))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <Skeleton className="h-40" />;
  if (!data) return <Alert variant="info">No inventory data yet. Start by adding ingredients.</Alert>;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Ingredients" value={data.totalIngredients} />
        <StatCard label="Low Stock Items" value={data.lowStockCount} className={data.lowStockCount > 0 ? 'border-amber-300 bg-amber-50' : ''} />
        <StatCard label="Total Stock Value" value={`₹${data.totalStockValue.toLocaleString()}`} />
      </div>
      {data.lowStockItems?.length > 0 && (
        <Card title="Low Stock Alerts">
          <div className="divide-y divide-gray-100">
            {data.lowStockItems.map((item) => (
              <div key={item._id} className="flex items-center justify-between py-2">
                <span className="font-medium text-gray-800">{item.name}</span>
                <div className="flex items-center gap-2">
                  <Badge variant="warning">{item.currentStock} {item.unit}</Badge>
                  <span className="text-xs text-gray-500">min: {item.minimumStock} {item.unit}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// ==================== Ingredients Tab ====================

export function IngredientsTab({ restaurantId, restaurant }) {
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [bulkAccepting, setBulkAccepting] = useState(false);
  const [acceptingId, setAcceptingId] = useState(null);
  const parEnabled = !!(restaurant && hasPlanFeature(restaurant, 'brainSuggestedPar'));
  const [form, setForm] = useState({
    name: '',
    unit: 'kg',
    currentStock: '',
    minimumStock: '',
    costPerUnit: '',
    expiryDate: '',
    category: 'Other',
    supplierId: '',
  });

  const emptyIngredientForm = () => ({
    name: '',
    unit: 'kg',
    currentStock: '',
    minimumStock: '',
    costPerUnit: '',
    category: 'Other',
    supplierId: '',
  });

  const fetch = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
      axios.get(`/restaurants/${restaurantId}/inventory/suppliers`),
    ])
      .then(([ingRes, supRes]) => {
        setItems(ingRes.data);
        setSuppliers(supRes.data);
      })
      .catch(() => setError('Failed to load ingredients'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetch(); }, [fetch]);

  const toDateInputValue = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  };

  const resetForm = () => {
    setForm(emptyIngredientForm());
    setEditingId(null);
    setShowForm(false);
  };

  const openAdd = () => {
    setForm(emptyIngredientForm());
    setEditingId(null);
    setShowForm(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const payload = {
      ...form,
      currentStock: Number(form.currentStock) || 0,
      minimumStock: Number(form.minimumStock) || 0,
      costPerUnit: Number(form.costPerUnit) || 0,
    };
    if (form.expiryDate && String(form.expiryDate).trim()) {
      payload.expiryDate = String(form.expiryDate).trim();
    } else {
      payload.expiryDate = null;
    }
    if (!editingId && payload.supplierId === '') delete payload.supplierId;
    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/ingredients/${editingId}`, payload)
      : axios.post(`/restaurants/${restaurantId}/inventory/ingredients`, payload);
    req.then(() => { resetForm(); fetch(); }).catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const startEdit = (item) => {
    setForm({
      name: item.name,
      unit: item.unit,
      currentStock: item.currentStock,
      minimumStock: item.minimumStock,
      costPerUnit: item.costPerUnit,
      expiryDate: toDateInputValue(item.expiryDate),
      category: item.category || 'Other',
      supplierId: item.supplierId?._id || '',
    });
    setEditingId(item._id);
    setShowForm(true);
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this ingredient?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/ingredients/${id}`).then(fetch);
  };

  const acceptPar = (ingredientId) => {
    setAcceptingId(ingredientId);
    axios
      .post(`/restaurants/${restaurantId}/inventory/ingredients/${ingredientId}/accept-suggested-par`)
      .then(() => fetch())
      .catch((err) => setError(err.response?.data?.error || 'Could not accept suggestion'))
      .finally(() => setAcceptingId(null));
  };

  const acceptAllPars = () => {
    if (!confirm('Accept the Brain\u2019s suggested minimums for every ingredient with par = 0?')) return;
    setBulkAccepting(true);
    axios
      .post(`/restaurants/${restaurantId}/inventory/accept-all-suggested-pars`, { onlyUnset: true })
      .then(() => fetch())
      .catch((err) => setError(err.response?.data?.error || 'Bulk accept failed'))
      .finally(() => setBulkAccepting(false));
  };

  const unsetSuggestions = items.filter(
    (i) => parEnabled && i.suggestedMinimumStock != null && (!i.minimumStock || i.minimumStock === 0)
  );
  const showBulkBanner = unsetSuggestions.length >= 5;

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      {showBulkBanner && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-900">
          <div>
            <strong>{unsetSuggestions.length} ingredients</strong> have no minimum set. The Brain has suggested par levels based on 28-day usage.
          </div>
          <Button size="sm" onClick={acceptAllPars} disabled={bulkAccepting}>
            {bulkAccepting ? 'Accepting…' : 'Accept all'}
          </Button>
        </div>
      )}
      <div className="flex justify-end">
        <Button onClick={() => (showForm ? resetForm() : openAdd())}>{showForm ? 'Cancel' : 'Add Ingredient'}</Button>
      </div>
      <InventoryFormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Editing: ${form.name || 'Ingredient'}` : 'Add ingredient'}
        subtitle={editingId ? 'Update details below, then save.' : 'Enter details for the new ingredient.'}
      >
        <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-1">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Name *</label>
            <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Unit *</label>
            <select value={form.unit} onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Category</label>
            <select value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              {INGREDIENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Supplier (optional)</label>
            <select
              value={form.supplierId}
              onChange={(e) => setForm((p) => ({ ...p, supplierId: e.target.value }))}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {suppliers.map((s) => (
                <option key={s._id} value={s._id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Current Stock</label>
            <Input
              type="number"
              min={0}
              step="any"
              className={INVENTORY_NUM_INPUT_CLASS}
              value={form.currentStock}
              onChange={(e) => setForm((p) => ({ ...p, currentStock: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Minimum Stock</label>
            <Input
              type="number"
              min={0}
              step="any"
              className={INVENTORY_NUM_INPUT_CLASS}
              value={form.minimumStock}
              onChange={(e) => setForm((p) => ({ ...p, minimumStock: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Cost per Unit (₹)</label>
            <Input
              type="number"
              min={0}
              step="any"
              className={INVENTORY_NUM_INPUT_CLASS}
              value={form.costPerUnit}
              onChange={(e) => setForm((p) => ({ ...p, costPerUnit: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button variant="secondary" type="button" onClick={resetForm}>Cancel</Button>
            <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
          </div>
        </form>
      </InventoryFormDrawer>
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Name</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Category</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Stock</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Min</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Cost/Unit</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Expiry</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item._id}
                  className={`border-b border-gray-100 hover:bg-gray-50/50 ${editingId && item._id === editingId ? 'bg-primary-50/60 ring-2 ring-inset ring-primary-500' : ''}`}
                >
                  <td className="px-4 py-3 font-medium text-gray-900">{item.name}</td>
                  <td className="px-4 py-3 text-gray-600">{item.category}</td>
                  <td className="px-4 py-3">
                    <span className={item.currentStock <= item.minimumStock && item.minimumStock > 0 ? 'font-semibold text-red-600' : ''}>
                      {item.currentStock} {item.unit}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{item.minimumStock} {item.unit}</span>
                      {parEnabled && item.suggestedMinimumStock != null && item.suggestedMinimumStock !== item.minimumStock && (
                        <button
                          type="button"
                          onClick={() => acceptPar(item._id)}
                          disabled={acceptingId === item._id}
                          title={item.suggestedMinimumStockBasis || 'Brain suggestion'}
                          className="inline-flex items-center gap-1 rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-700 hover:bg-primary-100 disabled:opacity-60"
                        >
                          Brain: {item.suggestedMinimumStock} {item.unit}
                          <span className="text-primary-500">· accept</span>
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">₹{item.costPerUnit}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {item.expiryDate ? toDateInputValue(item.expiryDate) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <Button variant="secondary" size="sm" onClick={() => startEdit(item)}>Edit</Button>
                      <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(item._id)}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">No ingredients added yet</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ==================== Suppliers Tab ====================

export function SuppliersTab({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', contactName: '', phone: '', email: '', paymentTerms: '', leadTimeDays: '1', notes: '' });

  const fetch = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    axios.get(`/restaurants/${restaurantId}/inventory/suppliers`)
      .then(({ data }) => setItems(data))
      .catch(() => setError('Failed to load suppliers'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetch(); }, [fetch]);

  const emptySupplierForm = () => ({ name: '', contactName: '', phone: '', email: '', paymentTerms: '', leadTimeDays: '1', notes: '' });

  const resetForm = () => {
    setForm(emptySupplierForm());
    setEditingId(null);
    setShowForm(false);
  };

  const openAdd = () => {
    setForm(emptySupplierForm());
    setEditingId(null);
    setShowForm(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/suppliers/${editingId}`, form)
      : axios.post(`/restaurants/${restaurantId}/inventory/suppliers`, form);
    req.then(() => { resetForm(); fetch(); }).catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const startEdit = (item) => {
    setForm({
      name: item.name,
      contactName: item.contactName || '',
      phone: item.phone || '',
      email: item.email || '',
      paymentTerms: item.paymentTerms || '',
      leadTimeDays: String(item.leadTimeDays ?? 1),
      notes: item.notes || '',
    });
    setEditingId(item._id);
    setShowForm(true);
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this supplier?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/suppliers/${id}`).then(fetch);
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => (showForm ? resetForm() : openAdd())}>{showForm ? 'Cancel' : 'Add Supplier'}</Button>
      </div>
      <InventoryFormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Editing: ${form.name || 'Supplier'}` : 'Add supplier'}
        subtitle={editingId ? 'Update supplier details below.' : 'Enter supplier contact and lead time.'}
      >
        <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-1">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Supplier Name *</label>
            <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Contact Name</label>
            <Input value={form.contactName} onChange={(e) => setForm((p) => ({ ...p, contactName: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Phone</label>
            <Input value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Email</label>
            <Input type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Payment Terms</label>
            <Input value={form.paymentTerms} onChange={(e) => setForm((p) => ({ ...p, paymentTerms: e.target.value }))} placeholder="e.g. Net 30" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Lead Time (days)</label>
            <Input
              type="number"
              min={0}
              step="any"
              className={INVENTORY_NUM_INPUT_CLASS}
              value={form.leadTimeDays}
              onChange={(e) => setForm((p) => ({ ...p, leadTimeDays: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
            <textarea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" rows={2} />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button variant="secondary" type="button" onClick={resetForm}>Cancel</Button>
            <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
          </div>
        </form>
      </InventoryFormDrawer>
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Name</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Contact</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Phone</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Lead Time</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item._id}
                  className={`border-b border-gray-100 hover:bg-gray-50/50 ${editingId && item._id === editingId ? 'bg-primary-50/60 ring-2 ring-inset ring-primary-500' : ''}`}
                >
                  <td className="px-4 py-3 font-medium text-gray-900">{item.name}</td>
                  <td className="px-4 py-3 text-gray-600">{item.contactName || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{item.phone || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{item.leadTimeDays} day{item.leadTimeDays !== 1 ? 's' : ''}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <Button variant="secondary" size="sm" onClick={() => startEdit(item)}>Edit</Button>
                      <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(item._id)}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">No suppliers added yet</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ==================== Recipes Tab ====================

export function RecipesTab({ restaurantId }) {
  const [recipes, setRecipes] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingRecipeId, setEditingRecipeId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ menuItemId: '', yield: '1', ingredients: [] });

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/recipes`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
      axios.get(`/restaurants/${restaurantId}/menu/items`),
    ]).then(([r, i, m]) => {
      setRecipes(r.data);
      setIngredients(i.data);
      setMenuItems(m.data);
    }).catch(() => setError('Failed to load'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => {
    setForm({ menuItemId: '', yield: '1', ingredients: [] });
    setEditingRecipeId(null);
    setShowForm(false);
  };

  const openAdd = () => {
    setForm({ menuItemId: '', yield: '1', ingredients: [] });
    setEditingRecipeId(null);
    setShowForm(true);
  };

  const addIngRow = () => setForm((p) => ({ ...p, ingredients: [...p.ingredients, { ingredientId: '', quantity: '' }] }));

  const updateIngRow = (idx, field, val) => setForm((p) => {
    const updated = [...p.ingredients];
    updated[idx] = { ...updated[idx], [field]: val };
    return { ...p, ingredients: updated };
  });

  const removeIngRow = (idx) => setForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }));

  const startEditRecipe = (r) => {
    const mid = r.menuItemId?._id ?? r.menuItemId;
    setForm({
      menuItemId: mid ? String(mid) : '',
      yield: String(r.yield ?? 1),
      ingredients: (r.ingredients || []).map((ri) => ({
        ingredientId: ri.ingredientId?._id ? String(ri.ingredientId._id) : String(ri.ingredientId || ''),
        quantity: String(ri.quantity ?? ''),
        unit: ri.unit || '',
      })),
    });
    setEditingRecipeId(r._id);
    setShowForm(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const ingredientsPayload = form.ingredients.filter((i) => i.ingredientId && i.quantity).map((i) => ({
      ingredientId: i.ingredientId,
      quantity: Number(i.quantity) || 0,
      ...(i.unit ? { unit: i.unit } : {}),
    }));
    const req = editingRecipeId
      ? axios.put(`/restaurants/${restaurantId}/inventory/recipes/${editingRecipeId}`, {
          yield: Number(form.yield) || 1,
          ingredients: ingredientsPayload,
        })
      : axios.post(`/restaurants/${restaurantId}/inventory/recipes`, {
          menuItemId: form.menuItemId,
          yield: Number(form.yield) || 1,
          ingredients: ingredientsPayload,
        });
    req.then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this recipe card?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/recipes/${id}`).then(fetchAll);
  };

  if (loading) return <Skeleton className="h-40" />;

  const editingRecipeMenuName =
    editingRecipeId && recipes.find((x) => x._id === editingRecipeId)?.menuItemId?.name;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => (showForm ? resetForm() : openAdd())}>{showForm ? 'Cancel' : 'Add Recipe'}</Button>
      </div>
      <InventoryFormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingRecipeId ? `Editing: ${editingRecipeMenuName || 'Recipe'}` : 'Add recipe'}
        subtitle={editingRecipeId ? 'Adjust yield and ingredient lines, then update.' : 'Link a menu item to its ingredient recipe.'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-1">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Menu Item *</label>
              <select
                value={form.menuItemId}
                onChange={(e) => setForm((p) => ({ ...p, menuItemId: e.target.value }))}
                disabled={!!editingRecipeId}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
                required={!editingRecipeId}
              >
                <option value="">Select menu item...</option>
                {menuItems.map((m) => <option key={m._id} value={m._id}>{m.name} ({m.category})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Yield (portions)</label>
              <Input
                type="number"
                min={0.01}
                step="any"
                className={INVENTORY_NUM_INPUT_CLASS}
                value={form.yield}
                onChange={(e) => setForm((p) => ({ ...p, yield: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-gray-700">Ingredients</span>
              <Button variant="secondary" size="sm" onClick={addIngRow} type="button">+ Add Row</Button>
            </div>
            {form.ingredients.length === 0 && <p className="text-sm text-gray-400">No ingredients added. Click &quot;+ Add Row&quot;.</p>}
            {form.ingredients.map((row, idx) => (
              <div key={idx} className="mb-2 flex flex-wrap items-center gap-2">
                <select value={row.ingredientId} onChange={(e) => updateIngRow(idx, 'ingredientId', e.target.value)} className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  <option value="">Select ingredient...</option>
                  {ingredients.map((ing) => <option key={ing._id} value={ing._id}>{ing.name} ({ing.unit})</option>)}
                </select>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={row.quantity}
                  onChange={(e) => updateIngRow(idx, 'quantity', e.target.value)}
                  placeholder="Qty"
                  className={`w-24 ${INVENTORY_NUM_INPUT_CLASS}`}
                />
                <Button variant="ghost" size="sm" className="text-red-600" onClick={() => removeIngRow(idx)} type="button">×</Button>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" onClick={resetForm} type="button">Cancel</Button>
            <Button type="submit">{editingRecipeId ? 'Update Recipe' : 'Save Recipe'}</Button>
          </div>
        </form>
      </InventoryFormDrawer>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {recipes.map((r) => (
          <Card
            key={r._id}
            className={`relative ${r._id === editingRecipeId ? 'ring-2 ring-primary-500 ring-offset-2' : ''}`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-gray-900">{r.menuItemId?.name || 'Unknown item'}</h3>
                <p className="text-xs text-gray-500">{r.menuItemId?.category}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="secondary" size="sm" onClick={() => startEditRecipe(r)}>Edit</Button>
                <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(r._id)}>Delete</Button>
              </div>
            </div>
            <div className="mb-2 text-sm">
              <span className="text-gray-500">Cost: </span>
              <span className="font-semibold text-gray-800">₹{(r.calculatedCost || 0).toFixed(2)}</span>
              {r.menuItemId?.price && (
                <span className="ml-2 text-gray-500">Margin: {Math.round(((r.menuItemId.price - (r.calculatedCost || 0)) / r.menuItemId.price) * 100)}%</span>
              )}
            </div>
            <div className="text-xs text-gray-600">
              <span className="font-medium">Yield:</span> {r.yield} portion{r.yield !== 1 ? 's' : ''}
            </div>
            {r.ingredients?.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-gray-500">
                {r.ingredients.map((ri, idx) => (
                  <li key={idx}>{ri.ingredientId?.name || '?'}: {ri.quantity} {ri.ingredientId?.unit || ''}</li>
                ))}
              </ul>
            )}
          </Card>
        ))}
        {recipes.length === 0 && <p className="col-span-full text-center text-gray-400 py-8">No recipes created yet. Link menu items to their ingredient recipes for automatic cost tracking.</p>}
      </div>
    </div>
  );
}

// ==================== Preparations Tab (add-ons: chutneys, sauces) ====================

export function PreparationsTab({ restaurantId }) {
  const [list, setList] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', category: '', price: '0', yield: '1', ingredients: [] });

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
      .catch(() => setError('Failed to load'))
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

  const addIngRow = () => setForm((p) => ({ ...p, ingredients: [...p.ingredients, { ingredientId: '', quantity: '' }] }));
  const updateIngRow = (idx, field, val) => setForm((p) => {
    const updated = [...p.ingredients];
    updated[idx] = { ...updated[idx], [field]: val };
    return { ...p, ingredients: updated };
  });
  const removeIngRow = (idx) => setForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const payload = {
      name: form.name.trim(),
      category: form.category.trim() || undefined,
      price: Number(form.price) || 0,
      yield: Number(form.yield) || 1,
      ingredients: form.ingredients.filter((i) => i.ingredientId && i.quantity).map((i) => ({
        ingredientId: i.ingredientId,
        quantity: Number(i.quantity) || 0,
      })),
    };
    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/preparations/${editingId}`, payload)
      : axios.post(`/restaurants/${restaurantId}/inventory/preparations`, payload);
    req.then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const startEdit = (p) => {
    setForm({
      name: p.name || '',
      category: p.category || '',
      price: String(p.price ?? 0),
      yield: String(p.yield ?? 1),
      ingredients: (p.ingredients || []).map((ri) => ({
        ingredientId: ri.ingredientId?._id ? String(ri.ingredientId._id) : String(ri.ingredientId || ''),
        quantity: String(ri.quantity ?? ''),
      })),
    });
    setEditingId(p._id);
    setShowForm(true);
  };

  const handleDelete = (id) => {
    if (!confirm('Deactivate this preparation? It will no longer deduct stock or appear in menu picks.')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/preparations/${id}`).then(fetchAll);
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <p className="text-sm text-gray-600">
        Preparations are add-ons (chutneys, sauces) with optional price. Link them to menu modifier options in Menu Manager; ingredients deduct when customers order.
      </p>
      <div className="flex justify-end">
        <Button onClick={() => (showForm ? resetForm() : openAdd())}>{showForm ? 'Cancel' : 'Add Preparation'}</Button>
      </div>
      <InventoryFormDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Editing: ${form.name || 'Preparation'}` : 'Add preparation'}
        subtitle={editingId ? 'Update pricing, yield, or ingredient lines.' : 'Create a prep add-on (chutney, sauce, etc.).'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-1">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Name *</label>
              <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required placeholder="e.g. Green chutney" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Category</label>
              <Input value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} placeholder="Chutney, Sauce…" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Customer price (₹)</label>
              <Input
                type="number"
                min={0}
                step="any"
                className={INVENTORY_NUM_INPUT_CLASS}
                value={form.price}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              />
              <p className="mt-0.5 text-xs text-gray-500">0 = complimentary</p>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Yield (portions)</label>
              <Input
                type="number"
                min={0.01}
                step="any"
                className={INVENTORY_NUM_INPUT_CLASS}
                value={form.yield}
                onChange={(e) => setForm((p) => ({ ...p, yield: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-gray-700">Ingredients</span>
              <Button variant="secondary" size="sm" type="button" onClick={addIngRow}>+ Add Row</Button>
            </div>
            {form.ingredients.map((row, idx) => (
              <div key={idx} className="mb-2 flex flex-wrap items-center gap-2">
                <select value={row.ingredientId} onChange={(e) => updateIngRow(idx, 'ingredientId', e.target.value)} className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  <option value="">Select ingredient...</option>
                  {ingredients.map((ing) => <option key={ing._id} value={ing._id}>{ing.name} ({ing.unit})</option>)}
                </select>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={row.quantity}
                  onChange={(e) => updateIngRow(idx, 'quantity', e.target.value)}
                  placeholder="Qty"
                  className={`w-24 ${INVENTORY_NUM_INPUT_CLASS}`}
                />
                <Button variant="ghost" size="sm" className="text-red-600" type="button" onClick={() => removeIngRow(idx)}>×</Button>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" type="button" onClick={resetForm}>Cancel</Button>
            <Button type="submit">{editingId ? 'Update' : 'Create'}</Button>
          </div>
        </form>
      </InventoryFormDrawer>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((p) => (
          <Card
            key={p._id}
            className={`${!p.isActive ? 'opacity-60 ' : ''}${editingId && p._id === editingId ? 'ring-2 ring-primary-500 ring-offset-2' : ''}`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-gray-900">{p.name}</h3>
                {p.category && <p className="text-xs text-gray-500">{p.category}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                {p.isActive && <Button variant="secondary" size="sm" onClick={() => startEdit(p)}>Edit</Button>}
                {p.isActive && <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(p._id)}>Deactivate</Button>}
              </div>
            </div>
            <p className="text-sm text-gray-700">
              {Number(p.price) > 0 ? `₹${p.price}` : <span className="text-green-700">Free</span>}
              <span className="ml-2 text-xs text-gray-500">Cost ₹{(p.calculatedCost || 0).toFixed(2)}</span>
            </p>
            <p className="text-xs text-gray-500">{p.ingredients?.length || 0} ingredient(s) · yield {p.yield}</p>
            {!p.isActive && <Badge variant="secondary" className="mt-2">Inactive</Badge>}
          </Card>
        ))}
        {list.length === 0 && <p className="col-span-full py-8 text-center text-gray-400">No preparations yet.</p>}
      </div>
    </div>
  );
}

// ==================== Stock report ====================

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local 'YYYY-MM-DD'
const stockReportDefault = (period) => {
  const ymd = todayYmd();
  if (period === 'monthly') return ymd.slice(0, 7);
  if (period === 'yearly') return ymd.slice(0, 4);
  return ymd;
};

function fmtQty(n, unit) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) < 0.0005) return unit ? `0 ${unit}` : '0';
  const s = v.toLocaleString(undefined, { maximumFractionDigits: 3 });
  return unit ? `${s} ${unit}` : s;
}

function fmtSigned(n, unit) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) < 0.0005) return unit ? `0 ${unit}` : '0';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toLocaleString(undefined, { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ''}`;
}

function downloadCsv(filename, rows, headers) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [
    headers.map((h) => esc(h.label)).join(','),
    ...rows.map((r) => headers.map((h) => esc(h.value(r))).join(',')),
  ].join('\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function StockReportTab({ restaurantId }) {
  const [period, setPeriod] = useState('daily');
  const [date, setDate] = useState(() => stockReportDefault('daily'));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handlePeriodChange = (next) => {
    setPeriod(next);
    setDate(stockReportDefault(next));
  };

  const fetchReport = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    axios
      .get(`/restaurants/${restaurantId}/inventory/stock-report`, { params: { period, date } })
      .then(({ data: res }) => setData(res))
      .catch(() => setError('Failed to load report'))
      .finally(() => setLoading(false));
  }, [restaurantId, period, date]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const rows = data?.rows ?? [];
  const totals = data?.totals ?? {};
  const hasRows = rows.length > 0;
  const anyAdjusted = rows.some((r) => Math.abs(Number(r.adjusted) || 0) > 0.0005);
  const anyVariance = rows.some((r) => Math.abs(Number(r.variance) || 0) > 0.0005);

  const periodLabel =
    period === 'yearly' ? `Year ${date}` :
    period === 'monthly' ? `Month of ${date}` :
    `Day of ${date}`;

  const exportCsv = () => {
    if (!hasRows) return;
    const headers = [
      { label: 'Ingredient', value: (r) => r.name },
      { label: 'Unit', value: (r) => r.unit || '' },
      { label: 'Opening', value: (r) => r.opening },
      { label: 'Purchased', value: (r) => r.purchased },
      { label: 'Produced', value: (r) => r.produced },
      { label: 'Received (total)', value: (r) => r.received },
      { label: 'Consumed', value: (r) => r.consumed },
      { label: 'Wasted', value: (r) => r.wasted },
      { label: 'Adjusted', value: (r) => r.adjusted },
      { label: 'Closing', value: (r) => r.closing },
      { label: 'Live stock', value: (r) => r.currentStock },
      { label: 'Variance', value: (r) => r.variance },
    ];
    downloadCsv(`stock-report-${period}-${date}.csv`, rows, headers);
  };

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-600">Period</label>
            <select
              value={period}
              onChange={(e) => handlePeriodChange(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="daily">Daily</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-600">
              {period === 'yearly' ? 'Year' : period === 'monthly' ? 'Month' : 'Date'}
            </label>
            {period === 'yearly' ? (
              <Input
                type="number"
                min="2020"
                max="2100"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-28"
              />
            ) : (
              <Input
                type={period === 'monthly' ? 'month' : 'date'}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-auto"
              />
            )}
          </div>
          <Button variant="secondary" onClick={fetchReport} loading={loading}>Refresh</Button>
          <Button variant="ghost" onClick={exportCsv} disabled={!hasRows}>Export CSV</Button>
          <div className="ml-auto text-xs text-gray-500">
            {periodLabel}
            {data?.timezone ? ` · ${data.timezone}` : ''}
          </div>
        </div>
      </Card>

      {loading && !data ? (
        <Skeleton className="h-48" />
      ) : !hasRows ? (
        <Alert variant="info">No ingredients to report on yet. Add ingredients and record activity to see movement here.</Alert>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-600">
                  <th className="px-3 py-2">Ingredient</th>
                  <th className="px-3 py-2 text-right">Opening</th>
                  <th className="px-3 py-2 text-right">
                    <span className="text-emerald-700">Received ↑</span>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <span className="text-gray-700">Consumed ↓</span>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <span className="text-amber-700">Wasted</span>
                  </th>
                  {anyAdjusted && <th className="px-3 py-2 text-right">Adjusted</th>}
                  <th className="px-3 py-2 text-right">Closing</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const hasVariance = Math.abs(Number(r.variance) || 0) > 0.0005;
                  const receivedTitle = [
                    r.purchased ? `Purchased: ${fmtQty(r.purchased, r.unit)}` : null,
                    r.produced ? `Produced: ${fmtQty(r.produced, r.unit)}` : null,
                  ].filter(Boolean).join(' · ') || 'No receipts';
                  return (
                    <tr key={r.ingredientId} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2">
                        <div className="font-medium text-gray-900">{r.name}</div>
                        <div className="text-xs text-gray-500">{r.unit}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtQty(r.opening, r.unit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700" title={receivedTitle}>
                        {fmtQty(r.received, r.unit)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-800">{fmtQty(r.consumed, r.unit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-700">{fmtQty(r.wasted, r.unit)}</td>
                      {anyAdjusted && (
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">{fmtSigned(r.adjusted, r.unit)}</td>
                      )}
                      <td className="px-3 py-2 text-right">
                        <div className="tabular-nums font-medium text-gray-900">{fmtQty(r.closing, r.unit)}</div>
                        {hasVariance && (
                          <div
                            className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200"
                            title="Difference between closing and live stock — usually means activity happened after the report period."
                          >
                            live {fmtSigned(r.variance, r.unit)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t bg-gray-50 text-sm font-medium text-gray-700">
                  <td className="px-3 py-2">Total ({rows.length})</td>
                  <td className="px-3 py-2"></td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{fmtQty(totals.received)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtQty(totals.consumed)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700">{fmtQty(totals.wasted)}</td>
                  {anyAdjusted && <td className="px-3 py-2 text-right tabular-nums">{fmtSigned(totals.adjusted)}</td>}
                  <td className="px-3 py-2"></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 px-1 text-xs text-gray-500">
            <strong>Received</strong> = purchases + preparations produced. <strong>Consumed</strong> = sold in orders + used as raw ingredients in preparations.
            {anyVariance && ' The "live" chip on closing means stock changed after the selected period — totals still reflect the period itself.'}
          </p>
        </Card>
      )}
    </div>
  );
}

export function StockTakeTab({ restaurantId }) {
  const [ingredients, setIngredients] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const fetchIng = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/inventory/ingredients?active=true`)
      .then(({ data }) => {
        setIngredients(data);
        const m = {};
        data.forEach((i) => { m[i._id] = String(i.currentStock ?? ''); });
        setCounts(m);
      })
      .catch(() => setError('Failed to load ingredients'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchIng(); }, [fetchIng]);

  const submit = () => {
    setError('');
    setSubmitting(true);
    const items = ingredients.map((i) => ({
      ingredientId: i._id,
      actualStock: counts[i._id] === '' ? i.currentStock : Number(counts[i._id]),
    }));
    axios
      .post(`/restaurants/${restaurantId}/inventory/stock-take`, { items })
      .then(({ data }) => { setResult(data.results); fetchIng(); })
      .catch((err) => setError(err.response?.data?.error || 'Stock take failed'))
      .finally(() => setSubmitting(false));
  };

  if (loading) return <Skeleton className="h-64" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <p className="text-sm text-gray-600">Enter counted stock. Differences are logged as adjustments and inventory is updated.</p>
      <Card>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto">
          {ingredients.map((i) => (
            <div key={i._id} className="flex flex-wrap items-center gap-2 border-b border-gray-100 py-2">
              <span className="min-w-[140px] flex-1 font-medium text-gray-900">{i.name}</span>
              <span className="text-xs text-gray-500">System: {i.currentStock} {i.unit}</span>
              <Input
                type="number"
                step="any"
                className={`${INVENTORY_NUM_INPUT_CLASS} w-28`}
                value={counts[i._id] ?? ''}
                onChange={(e) => setCounts((p) => ({ ...p, [i._id]: e.target.value }))}
                placeholder="Count"
              />
              <span className="text-xs text-gray-500">{i.unit}</span>
            </div>
          ))}
        </div>
        <Button className="mt-4" onClick={submit} loading={submitting}>Submit stock take</Button>
      </Card>
      {result && (
        <Card title="Last result">
          <ul className="text-sm space-y-1">
            {result.filter((r) => r.adjusted).map((r) => (
              <li key={r.ingredientId} className="text-amber-800">
                {r.name}: adjusted by {r.delta > 0 ? '+' : ''}{r.delta}
              </li>
            ))}
            {result.every((r) => !r.adjusted) && <li className="text-gray-500">No discrepancies.</li>}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ==================== Purchase Orders Tab ====================

export function PurchaseOrdersTab({ restaurantId }) {
  const [orders, setOrders] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ supplierId: '', items: [], notes: '' });

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/purchase-orders`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
      axios.get(`/restaurants/${restaurantId}/inventory/suppliers`),
    ]).then(([o, i, s]) => {
      setOrders(o.data.orders || []);
      setIngredients(i.data);
      setSuppliers(s.data);
    }).catch(() => setError('Failed to load'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => {
    setForm({ supplierId: '', items: [], notes: '' });
    setShowForm(false);
  };

  const addItem = () => setForm((p) => ({ ...p, items: [...p.items, { ingredientId: '', orderedQty: '', unitCost: '' }] }));

  const updateItem = (idx, field, val) => setForm((p) => {
    const updated = [...p.items];
    updated[idx] = { ...updated[idx], [field]: val };
    if (field === 'ingredientId') {
      const ing = ingredients.find((i) => i._id === val);
      if (ing) updated[idx].ingredientName = ing.name;
    }
    return { ...p, items: updated };
  });

  const removeItem = (idx) => setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const payload = {
      supplierId: form.supplierId || undefined,
      notes: form.notes,
      // 9 Teas #22: a row with no quantity was not ordered.
      items: form.items.filter((i) => i.ingredientId && Number(i.orderedQty) > 0).map((i) => ({
        ingredientId: i.ingredientId,
        ingredientName: i.ingredientName || '',
        orderedQty: Number(i.orderedQty) || 0,
        unitCost: Number(i.unitCost) || 0,
      })),
    };
    axios.post(`/restaurants/${restaurantId}/inventory/purchase-orders`, payload)
      .then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Failed to create PO'));
  };

  const markSent = (id) => axios.patch(`/restaurants/${restaurantId}/inventory/purchase-orders/${id}/status`, { status: 'sent' }).then(fetchAll);
  const cancelPO = (id) => axios.patch(`/restaurants/${restaurantId}/inventory/purchase-orders/${id}/status`, { status: 'cancelled' }).then(fetchAll);

  const [receiveId, setReceiveId] = useState(null);
  const [receiveItems, setReceiveItems] = useState([]);

  const startReceive = (po) => {
    setReceiveId(po._id);
    setReceiveItems(
      po.items.map((i) => ({
        ingredientId: i.ingredientId?._id ?? i.ingredientId,
        receivedQty: String(i.orderedQty ?? ''),
      }))
    );
  };

  const handleReceive = () => {
    axios
      .post(`/restaurants/${restaurantId}/inventory/purchase-orders/${receiveId}/receive`, {
        items: receiveItems.map((ri) => ({
          ingredientId: ri.ingredientId,
          receivedQty: Number(ri.receivedQty) || 0,
        })),
      })
      .then(() => { setReceiveId(null); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Receive failed'));
  };

  if (loading) return <Skeleton className="h-40" />;

  const statusColors = { draft: 'neutral', sent: 'info', partial: 'warning', received: 'success', cancelled: 'danger' };

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => { resetForm(); setShowForm(!showForm); }}>{showForm ? 'Cancel' : 'New Purchase Order'}</Button>
      </div>
      {showForm && (
        <Card title="New Purchase Order">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Supplier</label>
                <select value={form.supplierId} onChange={(e) => setForm((p) => ({ ...p, supplierId: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  <option value="">Select supplier...</option>
                  {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
                <Input value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">Items</span>
                <Button variant="secondary" size="sm" onClick={addItem} type="button">+ Add Item</Button>
              </div>
              {form.items.map((row, idx) => (
                <div key={idx} className="mb-2 flex items-center gap-2">
                  <select value={row.ingredientId} onChange={(e) => updateItem(idx, 'ingredientId', e.target.value)} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm">
                    <option value="">Ingredient...</option>
                    {ingredients.map((ing) => <option key={ing._id} value={ing._id}>{ing.name} ({ing.unit})</option>)}
                  </select>
                  <Input type="number" min={0} step="any" value={row.orderedQty} onChange={(e) => updateItem(idx, 'orderedQty', e.target.value)} placeholder="Qty" className={`w-20 ${INVENTORY_NUM_INPUT_CLASS}`} />
                  <Input type="number" min={0} step="any" value={row.unitCost} onChange={(e) => updateItem(idx, 'unitCost', e.target.value)} placeholder="₹/unit" className={`w-24 ${INVENTORY_NUM_INPUT_CLASS}`} />
                  <Button variant="ghost" size="sm" className="text-red-600" onClick={() => removeItem(idx)} type="button">×</Button>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={resetForm} type="button">Cancel</Button>
              <Button type="submit">Create PO</Button>
            </div>
          </form>
        </Card>
      )}

      {receiveId && (
        <Card title="Receive Items">
          <div className="space-y-2 mb-4">
            {receiveItems.map((ri, idx) => {
              const ing = ingredients.find((i) => i._id === ri.ingredientId || i._id === ri.ingredientId?.toString());
              return (
                <div key={idx} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 text-gray-700">{ing?.name || ri.ingredientId}</span>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    value={ri.receivedQty}
                    onChange={(e) => {
                      const updated = [...receiveItems];
                      updated[idx] = { ...updated[idx], receivedQty: e.target.value };
                      setReceiveItems(updated);
                    }}
                    className={`w-24 ${INVENTORY_NUM_INPUT_CLASS}`}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReceiveId(null)}>Cancel</Button>
            <Button onClick={handleReceive}>Confirm Received</Button>
          </div>
        </Card>
      )}

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">PO #</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Supplier</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Items</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Total</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Status</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {orders.map((po) => (
                <tr key={po._id} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="px-4 py-3 font-medium text-gray-900">{po.poNumber}</td>
                  <td className="px-4 py-3 text-gray-600">{po.supplierId?.name || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{po.items?.length || 0}</td>
                  <td className="px-4 py-3 font-medium">₹{(po.totalAmount || 0).toLocaleString()}</td>
                  <td className="px-4 py-3"><Badge variant={statusColors[po.status] || 'neutral'}>{po.status}</Badge></td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      {po.status === 'draft' && <Button variant="secondary" size="sm" onClick={() => markSent(po._id)}>Mark Sent</Button>}
                      {(po.status === 'sent' || po.status === 'partial') && <Button variant="primary" size="sm" onClick={() => startReceive(po)}>Receive</Button>}
                      {po.status === 'draft' && <Button variant="ghost" size="sm" className="text-red-600" onClick={() => cancelPO(po._id)}>Cancel</Button>}
                    </div>
                  </td>
                </tr>
              ))}
              {orders.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No purchase orders yet</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ==================== Waste Log Tab ====================

export function WasteTab({ restaurantId }) {
  const [logs, setLogs] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ ingredientId: '', quantity: '', reason: 'spoilage', notes: '' });

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/waste`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
    ]).then(([w, i]) => {
      setLogs(w.data.logs || []);
      setIngredients(i.data);
    }).catch(() => setError('Failed to load'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const closeForm = () => {
    setShowForm(false);
    setForm({ ingredientId: '', quantity: '', reason: 'spoilage', notes: '' });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    axios.post(`/restaurants/${restaurantId}/inventory/waste`, form)
      .then(() => { closeForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Failed to log waste'));
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => (showForm ? closeForm() : setShowForm(true))}>{showForm ? 'Cancel' : 'Log Waste'}</Button>
      </div>
      <InventoryFormDrawer
        open={showForm}
        onClose={closeForm}
        title="Log waste"
        subtitle="Record spoilage or other inventory loss. Stock is reduced after save."
      >
        <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-1">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Ingredient *</label>
            <select value={form.ingredientId} onChange={(e) => setForm((p) => ({ ...p, ingredientId: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" required>
              <option value="">Select ingredient...</option>
              {ingredients.map((i) => <option key={i._id} value={i._id}>{i.name} ({i.unit})</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Quantity *</label>
            <Input
              type="number"
              min={0}
              step="any"
              className={INVENTORY_NUM_INPUT_CLASS}
              value={form.quantity}
              onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Reason</label>
            <select value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              {WASTE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
            <Input value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" onClick={closeForm} type="button">Cancel</Button>
            <Button type="submit">Log Waste</Button>
          </div>
        </form>
      </InventoryFormDrawer>
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Date</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Ingredient</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Qty</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Reason</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Logged By</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Notes</th>
            </tr></thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log._id} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="px-4 py-3 text-gray-600">{new Date(log.createdAt).toLocaleDateString('en-IN')}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{log.ingredientId?.name || log.ingredientName}</td>
                  <td className="px-4 py-3">{log.quantity} {log.unit || log.ingredientId?.unit || ''}</td>
                  <td className="px-4 py-3"><Badge variant="neutral">{WASTE_REASONS.find((r) => r.value === log.reason)?.label || log.reason}</Badge></td>
                  <td className="px-4 py-3 text-gray-600">{log.loggedByName || '—'}</td>
                  <td className="px-4 py-3 text-gray-500 max-w-[200px] truncate">{log.notes || '—'}</td>
                </tr>
              ))}
              {logs.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No waste logged yet</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
