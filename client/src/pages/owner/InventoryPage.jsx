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

const TABS = [
  { key: 'dashboard', label: 'Stock Overview' },
  { key: 'ingredients', label: 'Ingredients' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'recipes', label: 'Recipes' },
  { key: 'purchase-orders', label: 'Purchase Orders' },
  { key: 'waste', label: 'Waste Log' },
];

const INGREDIENT_CATEGORIES = ['Dairy', 'Produce', 'Dry Goods', 'Beverages', 'Meat', 'Spices', 'Oils', 'Bakery', 'Other'];
const UNITS = ['kg', 'g', 'litre', 'ml', 'piece', 'dozen', 'bunch', 'pack'];
const WASTE_REASONS = [
  { value: 'spoilage', label: 'Spoilage' },
  { value: 'cooking_error', label: 'Cooking Error' },
  { value: 'over_portion', label: 'Over Portion' },
  { value: 'breakage', label: 'Breakage' },
  { value: 'expired', label: 'Expired' },
  { value: 'other', label: 'Other' },
];

export default function InventoryPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const [tab, setTab] = useState('dashboard');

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
      {tab === 'dashboard' && <StockDashboard restaurantId={restaurantId} />}
      {tab === 'ingredients' && <IngredientsTab restaurantId={restaurantId} />}
      {tab === 'suppliers' && <SuppliersTab restaurantId={restaurantId} />}
      {tab === 'recipes' && <RecipesTab restaurantId={restaurantId} />}
      {tab === 'purchase-orders' && <PurchaseOrdersTab restaurantId={restaurantId} />}
      {tab === 'waste' && <WasteTab restaurantId={restaurantId} />}
    </div>
  );
}

// ==================== Stock Dashboard ====================

function StockDashboard({ restaurantId }) {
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

function IngredientsTab({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', unit: 'kg', currentStock: '', minimumStock: '', costPerUnit: '', category: 'Other', supplierId: '' });

  const fetch = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    axios.get(`/restaurants/${restaurantId}/inventory/ingredients`)
      .then(({ data }) => setItems(data))
      .catch(() => setError('Failed to load ingredients'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetch(); }, [fetch]);

  const resetForm = () => {
    setForm({ name: '', unit: 'kg', currentStock: '', minimumStock: '', costPerUnit: '', category: 'Other', supplierId: '' });
    setEditingId(null);
    setShowForm(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const payload = { ...form, currentStock: Number(form.currentStock) || 0, minimumStock: Number(form.minimumStock) || 0, costPerUnit: Number(form.costPerUnit) || 0 };
    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/ingredients/${editingId}`, payload)
      : axios.post(`/restaurants/${restaurantId}/inventory/ingredients`, payload);
    req.then(() => { resetForm(); fetch(); }).catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const startEdit = (item) => {
    setForm({ name: item.name, unit: item.unit, currentStock: item.currentStock, minimumStock: item.minimumStock, costPerUnit: item.costPerUnit, category: item.category || 'Other', supplierId: item.supplierId?._id || '' });
    setEditingId(item._id);
    setShowForm(true);
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this ingredient?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/ingredients/${id}`).then(fetch);
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => { resetForm(); setShowForm(!showForm); }}>{showForm ? 'Cancel' : 'Add Ingredient'}</Button>
      </div>
      {showForm && (
        <Card>
          <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
              <label className="mb-1 block text-sm font-medium text-gray-700">Current Stock</label>
              <Input type="number" min={0} step="any" value={form.currentStock} onChange={(e) => setForm((p) => ({ ...p, currentStock: e.target.value }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Minimum Stock</label>
              <Input type="number" min={0} step="any" value={form.minimumStock} onChange={(e) => setForm((p) => ({ ...p, minimumStock: e.target.value }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Cost per Unit (₹)</label>
              <Input type="number" min={0} step="any" value={form.costPerUnit} onChange={(e) => setForm((p) => ({ ...p, costPerUnit: e.target.value }))} />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2">
              <Button variant="secondary" onClick={resetForm}>Cancel</Button>
              <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
            </div>
          </form>
        </Card>
      )}
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Name</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Category</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Stock</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Min</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Cost/Unit</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item._id} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="px-4 py-3 font-medium text-gray-900">{item.name}</td>
                  <td className="px-4 py-3 text-gray-600">{item.category}</td>
                  <td className="px-4 py-3">
                    <span className={item.currentStock <= item.minimumStock && item.minimumStock > 0 ? 'font-semibold text-red-600' : ''}>
                      {item.currentStock} {item.unit}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{item.minimumStock} {item.unit}</td>
                  <td className="px-4 py-3">₹{item.costPerUnit}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <Button variant="secondary" size="sm" onClick={() => startEdit(item)}>Edit</Button>
                      <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(item._id)}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No ingredients added yet</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ==================== Suppliers Tab ====================

function SuppliersTab({ restaurantId }) {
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

  const resetForm = () => {
    setForm({ name: '', contactName: '', phone: '', email: '', paymentTerms: '', leadTimeDays: '1', notes: '' });
    setEditingId(null);
    setShowForm(false);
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
    setForm({ name: item.name, contactName: item.contactName || '', phone: item.phone || '', email: item.email || '', paymentTerms: item.paymentTerms || '', leadTimeDays: item.leadTimeDays || 1, notes: item.notes || '' });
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
        <Button onClick={() => { resetForm(); setShowForm(!showForm); }}>{showForm ? 'Cancel' : 'Add Supplier'}</Button>
      </div>
      {showForm && (
        <Card>
          <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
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
              <Input type="number" min={0} value={form.leadTimeDays} onChange={(e) => setForm((p) => ({ ...p, leadTimeDays: e.target.value }))} />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
              <textarea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" rows={2} />
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <Button variant="secondary" onClick={resetForm}>Cancel</Button>
              <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
            </div>
          </form>
        </Card>
      )}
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
                <tr key={item._id} className="border-b border-gray-100 hover:bg-gray-50/50">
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

function RecipesTab({ restaurantId }) {
  const [recipes, setRecipes] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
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
    setShowForm(false);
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
      menuItemId: form.menuItemId,
      yield: Number(form.yield) || 1,
      ingredients: form.ingredients.filter((i) => i.ingredientId && i.quantity).map((i) => ({
        ingredientId: i.ingredientId,
        quantity: Number(i.quantity) || 0,
      })),
    };
    axios.post(`/restaurants/${restaurantId}/inventory/recipes`, payload)
      .then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const handleDelete = (id) => {
    if (!confirm('Delete this recipe card?')) return;
    axios.delete(`/restaurants/${restaurantId}/inventory/recipes/${id}`).then(fetchAll);
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => { resetForm(); setShowForm(!showForm); }}>{showForm ? 'Cancel' : 'Add Recipe'}</Button>
      </div>
      {showForm && (
        <Card title="Recipe Card">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Menu Item *</label>
                <select value={form.menuItemId} onChange={(e) => setForm((p) => ({ ...p, menuItemId: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" required>
                  <option value="">Select menu item...</option>
                  {menuItems.map((m) => <option key={m._id} value={m._id}>{m.name} ({m.category})</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Yield (portions)</label>
                <Input type="number" min={0.01} step="any" value={form.yield} onChange={(e) => setForm((p) => ({ ...p, yield: e.target.value }))} />
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">Ingredients</span>
                <Button variant="secondary" size="sm" onClick={addIngRow} type="button">+ Add Row</Button>
              </div>
              {form.ingredients.length === 0 && <p className="text-sm text-gray-400">No ingredients added. Click &quot;+ Add Row&quot;.</p>}
              {form.ingredients.map((row, idx) => (
                <div key={idx} className="mb-2 flex items-center gap-2">
                  <select value={row.ingredientId} onChange={(e) => updateIngRow(idx, 'ingredientId', e.target.value)} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm">
                    <option value="">Select ingredient...</option>
                    {ingredients.map((ing) => <option key={ing._id} value={ing._id}>{ing.name} ({ing.unit})</option>)}
                  </select>
                  <Input type="number" min={0} step="any" value={row.quantity} onChange={(e) => updateIngRow(idx, 'quantity', e.target.value)} placeholder="Qty" className="w-24" />
                  <Button variant="ghost" size="sm" className="text-red-600" onClick={() => removeIngRow(idx)} type="button">×</Button>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={resetForm} type="button">Cancel</Button>
              <Button type="submit">Save Recipe</Button>
            </div>
          </form>
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {recipes.map((r) => (
          <Card key={r._id} className="relative">
            <div className="mb-2 flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-gray-900">{r.menuItemId?.name || 'Unknown item'}</h3>
                <p className="text-xs text-gray-500">{r.menuItemId?.category}</p>
              </div>
              <Button variant="ghost" size="sm" className="text-red-600" onClick={() => handleDelete(r._id)}>Delete</Button>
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

// ==================== Purchase Orders Tab ====================

function PurchaseOrdersTab({ restaurantId }) {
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
      items: form.items.filter((i) => i.ingredientId).map((i) => ({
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
    setReceiveItems(po.items.map((i) => ({ ingredientId: i.ingredientId, receivedQty: i.orderedQty })));
  };

  const handleReceive = () => {
    axios.post(`/restaurants/${restaurantId}/inventory/purchase-orders/${receiveId}/receive`, { items: receiveItems })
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
                  <Input type="number" min={0} step="any" value={row.orderedQty} onChange={(e) => updateItem(idx, 'orderedQty', e.target.value)} placeholder="Qty" className="w-20" />
                  <Input type="number" min={0} step="any" value={row.unitCost} onChange={(e) => updateItem(idx, 'unitCost', e.target.value)} placeholder="₹/unit" className="w-24" />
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
                  <Input type="number" min={0} step="any" value={ri.receivedQty} onChange={(e) => {
                    const updated = [...receiveItems];
                    updated[idx] = { ...updated[idx], receivedQty: Number(e.target.value) || 0 };
                    setReceiveItems(updated);
                  }} className="w-24" />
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

function WasteTab({ restaurantId }) {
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

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    axios.post(`/restaurants/${restaurantId}/inventory/waste`, form)
      .then(() => { setForm({ ingredientId: '', quantity: '', reason: 'spoilage', notes: '' }); setShowForm(false); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Failed to log waste'));
  };

  if (loading) return <Skeleton className="h-40" />;

  return (
    <div className="space-y-4">
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : 'Log Waste'}</Button>
      </div>
      {showForm && (
        <Card>
          <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Ingredient *</label>
              <select value={form.ingredientId} onChange={(e) => setForm((p) => ({ ...p, ingredientId: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" required>
                <option value="">Select ingredient...</option>
                {ingredients.map((i) => <option key={i._id} value={i._id}>{i.name} ({i.unit})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Quantity *</label>
              <Input type="number" min={0} step="any" value={form.quantity} onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))} required />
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
            <div className="sm:col-span-2 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowForm(false)} type="button">Cancel</Button>
              <Button type="submit">Log Waste</Button>
            </div>
          </form>
        </Card>
      )}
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
