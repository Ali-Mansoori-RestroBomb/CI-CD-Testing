import { useState, useRef, useEffect } from 'react';
import { createExpense, uploadReceipt, createExpenseCategory } from '../../../api/expenses.js';
import axios from '../../../api/axiosInstance.js';
import { listStock } from '../../../api/stockV2.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import VendorPicker from './VendorPicker.jsx';
import CategoryPicker from './CategoryPicker.jsx';
import SearchableSelect from '../../../components/ui/SearchableSelect.jsx';
import { purchaseUnitOptions, convertQuantity } from '../../../utils/unitConvert.js';
import { getCurrentShift } from '../../../api/cashRegister.js';
import { resolveCashSource } from '../cash-register/reserveDecision.js';

const TYPES = ['expense', 'withdrawal', 'deposit'];
const MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

function todayStr() {
  return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD (local)
}

const emptyRow = () => ({ ingredientId: '', quantity: '', amount: '', unit: '' });

export default function RecordExpenseForm({ restaurantId, categories, staff, defaultSpentByName, onCreated }) {
  const [type, setType] = useState('expense');
  const [amount, setAmount] = useState('');
  const [occurredAt, setOccurredAt] = useState(todayStr());
  const [categoryId, setCategoryId] = useState('');
  const [categoryName, setCategoryName] = useState(''); // typed/picked category text (create-on-the-fly)
  const [createdCats, setCreatedCats] = useState([]); // categories created inline this session
  const [subCategory, setSubCategory] = useState(''); // "Used for" — what the money was spent on
  const [paymentMode, setPaymentMode] = useState('cash');
  const [paidTo, setPaidTo] = useState('');
  const [supplierId, setSupplierId] = useState(null); // set when a saved vendor is picked/created
  const [spentByStaffId, setSpentByStaffId] = useState(''); // '' = the person recording (me)
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState(null);
  const fileInputRef = useRef(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Today's drawer available cash (expected). null = no open drawer → a cash expense never prompts.
  const [drawerExpected, setDrawerExpected] = useState(null);
  useEffect(() => {
    getCurrentShift(restaurantId)
      .then(({ data }) => setDrawerExpected(data?.open ? (data.cash?.expected ?? null) : null))
      .catch(() => setDrawerExpected(null));
  }, [restaurantId]);

  // Stock-purchase mode: this expense also adds ingredients to inventory. Owner/manager only
  // (they have inventory access — needed to load the ingredient list).
  const role = useAuthStore((s) => s.user?.role);
  const canStock = role === 'owner' || role === 'manager';
  const [stockMode, setStockMode] = useState(false);
  const [ingredients, setIngredients] = useState([]);
  const [rows, setRows] = useState([emptyRow()]);

  // 'deposit' is just cash into the drawer — no category / vendor / spent-by.
  const isDeposit = type === 'deposit';
  const categoryKind = type === 'withdrawal' ? 'withdrawal' : 'expense';
  // Merge server categories with any created inline this session so they show immediately.
  const allCategories = [...(categories || []), ...createdCats];
  const visibleCategories = allCategories.filter((c) => c.kind === categoryKind && !c.archived);
  const staffList = (staff || []).filter((s) => s.isActive !== false);

  // Task 8 made a v2 outlet's expense stock purchases move IngredientV2 stock
  // using the ids in `inventoryItems` — so on v2 the picker must offer
  // IngredientV2 ids, or "add to stock" silently moves nothing. Legacy path
  // (below) is unchanged when the flag is off.
  const restaurant = useRestaurant();
  const isV2 = restaurant?.flags?.inventoryV2 === true;
  const creditOn = restaurant?.flags?.supplierCredit === true;
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!stockMode || !canStock || ingredients.length) return;
    if (isV2) {
      listStock(restaurantId)
        .then(({ data }) => setIngredients((data?.rows || []).map((r) => ({ _id: r._id, name: r.name, unit: r.unit }))))
        .catch(() => setIngredients([]));
      return;
    }
    axios.get(`/restaurants/${restaurantId}/inventory/ingredients`)
      .then(({ data }) => setIngredients(Array.isArray(data) ? data : (data.items || data.ingredients || [])))
      .catch(() => setIngredients([]));
  }, [stockMode, canStock, restaurantId, ingredients.length, isV2]);

  const ingById = (id) => ingredients.find((i) => String(i._id) === String(id));
  const rowsTotal = Math.round(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0) * 100) / 100;
  const setRow = (i, patch) => setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => [...rs, emptyRow()]);
  const removeRow = (i) => setRows((rs) => (rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs));

  const resolveSpentBy = () => {
    if (!spentByStaffId) return { staffId: null, name: (defaultSpentByName || '').trim() };
    const s = staffList.find((x) => String(x._id) === spentByStaffId);
    return { staffId: s?._id || null, name: (s?.name || defaultSpentByName || '').trim() };
  };

  const reset = () => {
    setAmount(''); setPaidTo(''); setSupplierId(null); setNotes(''); setFile(null);
    setCategoryId(''); setCategoryName(''); setSubCategory('');
    setRows([emptyRow()]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const onTypeChange = (e) => {
    setType(e.target.value);
    setCategoryId(''); setCategoryName(''); // a category from the previous kind must not carry over
    if (e.target.value !== 'expense') setStockMode(false);
  };

  const toggleStock = (on) => {
    setStockMode(on);
    if (on && !categoryId) {
      const pref = visibleCategories.find((c) => /vegetable|raw material|grocer|dairy|bread|meat/i.test(c.name));
      if (pref) { setCategoryId(String(pref._id)); setCategoryName(pref.name); }
    }
  };

  // Resolve the category to an id: use the picked one, else create the typed name on the fly.
  // Returns '' when there's nothing to use (caller shows "choose a category").
  const ensureCategoryId = async () => {
    if (categoryId) return categoryId;
    const name = categoryName.trim();
    if (!name) return '';
    // Maybe it matches an existing category by name (typed but not explicitly picked).
    const match = visibleCategories.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    if (match) { setCategoryId(String(match._id)); return String(match._id); }
    try {
      const { data } = await createExpenseCategory(restaurantId, { name, kind: categoryKind });
      const cat = data?._id ? data : { _id: data?.id, name, kind: categoryKind };
      setCreatedCats((cs) => [...cs, cat]);
      setCategoryId(String(cat._id));
      return String(cat._id);
    } catch (err) {
      if (err?.response?.status === 409) {
        const existing = visibleCategories.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
        if (existing) { setCategoryId(String(existing._id)); return String(existing._id); }
      }
      throw err;
    }
  };

  const submit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setError('');
    setNotice('');

    // A credit purchase needs a saved supplier — the amount owed has to belong to someone.
    // The server refuses this too (400), but catching it here avoids a round-trip.
    if (creditOn && paymentMode === 'credit' && !supplierId) {
      setError('Pick the supplier for a credit purchase');
      return;
    }

    // A date-only "today" string parses as UTC midnight (05:30 IST) — before the cash
    // drawer's open time — which would hide the entry from the live Cash Register and the
    // saved Z-report. Send a real timestamp for today so it lands inside the open window.
    const occAt = occurredAt === todayStr() ? new Date().toISOString() : occurredAt;

    // Stock purchase: build inventory lines; amount is the sum (server authoritative).
    if (stockMode) {
      const items = rows
        .map((r) => {
          const ing = ingById(r.ingredientId);
          // Convert the entered qty (in the row's chosen unit) to the ingredient's
          // stock unit, so currentStock + costPerUnit stay in that unit.
          const quantity = convertQuantity(Number(r.quantity), r.unit || ing?.unit, ing?.unit);
          return { ingredientId: r.ingredientId, quantity, amount: Number(r.amount) };
        })
        .filter((r) => r.ingredientId && Number.isFinite(r.quantity) && r.quantity > 0 && Number.isFinite(r.amount) && r.amount >= 0);
      if (!items.length) { setError('Add at least one ingredient with quantity and amount'); return; }
      if (!categoryId && !categoryName.trim()) { setError('Choose or type a category'); return; }
      setSaving(true);
      try {
        const catId = await ensureCategoryId();
        if (!catId) { setError('Choose or type a category'); setSaving(false); return; }
        let receiptUrl = '';
        if (file) { const up = await uploadReceipt(restaurantId, file); receiptUrl = up.data?.url || ''; }
        const { data: created } = await createExpense(restaurantId, {
          type: 'expense', occurredAt: occAt, paymentMode, notes: notes.trim(), receiptUrl,
          category: catId, subCategory: subCategory.trim(), paidTo: paidTo.trim(), spentBy: resolveSpentBy(), inventoryItems: items,
          ...(supplierId ? { supplierId } : {}),
        });
        if (created?.approval?.status === 'pending') setNotice('Saved — waiting for approval');
        reset(); setStockMode(false);
        onCreated?.(created);
      } catch (err) {
        setError(err?.response?.data?.error || 'Could not save the entry');
      } finally { setSaving(false); }
      return;
    }

    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount greater than 0'); return; }
    if (!isDeposit && !categoryId && !categoryName.trim()) { setError('Choose or type a category'); return; }
    setSaving(true);
    try {
      let catId = '';
      if (!isDeposit) {
        catId = await ensureCategoryId();
        if (!catId) { setError('Choose or type a category'); setSaving(false); return; }
      }
      let receiptUrl = '';
      if (file) {
        const up = await uploadReceipt(restaurantId, file);
        receiptUrl = up.data?.url || '';
      }
      const body = { type, amount: amt, occurredAt: occAt, paymentMode, notes: notes.trim(), receiptUrl };
      if (!isDeposit) {
        body.category = catId;
        body.subCategory = subCategory.trim();
        body.paidTo = paidTo.trim();
        body.spentBy = resolveSpentBy();
        if (supplierId) body.supplierId = supplierId;
      }
      // A cash EXPENSE bigger than today's drawer asks to be paid from the overall reserve.
      if (type === 'expense') {
        const cashSource = resolveCashSource({
          paymentMode, amount: amt, drawerExpected,
          confirm: () => window.confirm(`Today's drawer has ₹${drawerExpected}. Take ₹${amt} from overall cash in hand instead?`),
        });
        if (cashSource === null) { setSaving(false); return; } // owner declined
        body.cashSource = cashSource;
      }
      const { data: created } = await createExpense(restaurantId, body);
      if (created?.approval?.status === 'pending') setNotice('Saved — waiting for approval');
      reset();
      onCreated?.(created);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the entry');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Record an entry">
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-gray-700">
          Type
          <select aria-label="Type" value={type} onChange={onTypeChange}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            {TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
          </select>
        </label>

        {/* Stock-purchase toggle (owner/manager, expense only) */}
        {type === 'expense' && canStock && (
          <label className="flex items-center gap-2 self-end text-sm font-medium text-gray-700">
            <input type="checkbox" checked={stockMode} onChange={(e) => toggleStock(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300" aria-label="Stock purchase (adds to inventory)" />
            Stock purchase — also add to inventory
          </label>
        )}

        {!stockMode && (
          <Input label="Amount (₹)" name="amount" type="number" min="0" step="0.01"
            value={amount} onChange={(e) => setAmount(e.target.value)} />
        )}

        <Input label="Date" name="occurredAt" type="date" max={todayStr()}
          value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />

        {!isDeposit && (
          <CategoryPicker
            restaurantId={restaurantId}
            kind={categoryKind}
            categories={allCategories}
            value={categoryName}
            categoryId={categoryId}
            onChange={({ name, categoryId: cid }) => { setCategoryName(name); setCategoryId(cid); }}
            onCreated={(cat) => setCreatedCats((cs) => [...cs, cat])}
          />
        )}

        {!isDeposit && (
          <Input
            label={type === 'withdrawal' ? 'For (person / reason)' : 'Used for'}
            name="subCategory"
            placeholder={type === 'withdrawal' ? 'e.g. Amit — salary advance' : 'e.g. Gas cylinder, repairs, cleaning'}
            value={subCategory}
            onChange={(e) => setSubCategory(e.target.value)}
          />
        )}

        {/* Ingredient rows — stock-purchase mode */}
        {stockMode && (
          <div className="sm:col-span-2 rounded-xl border border-gray-200 p-3">
            <div className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">Items bought</div>
            <div className="space-y-2">
              {rows.map((r, i) => {
                const ing = ingById(r.ingredientId);
                return (
                  <div key={i} className="flex items-center gap-2">
                    <SearchableSelect aria-label={`Ingredient ${i + 1}`} value={r.ingredientId}
                      onChange={(e) => setRow(i, { ingredientId: e.target.value, unit: '' })}
                      className="min-w-0 flex-[2] rounded-lg border border-gray-200 px-2 py-2 text-sm">
                      <option value="">Ingredient…</option>
                      {ingredients.map((x) => <option key={x._id} value={String(x._id)}>{x.name}</option>)}
                    </SearchableSelect>
                    <div className="flex items-center gap-1">
                      <input aria-label={`Quantity ${i + 1}`} type="number" min="0" step="0.001" placeholder="Qty"
                        value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })}
                        className="w-20 rounded-lg border border-gray-200 px-2 py-2 text-sm" />
                      {ing ? (
                        <select aria-label={`Unit ${i + 1}`} value={r.unit || ing.unit}
                          onChange={(e) => setRow(i, { unit: e.target.value })}
                          disabled={purchaseUnitOptions(ing.unit).length <= 1}
                          className="w-16 rounded-lg border border-gray-200 px-1 py-2 text-xs text-gray-700 disabled:bg-gray-50 disabled:text-gray-400">
                          {purchaseUnitOptions(ing.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                      ) : <span className="w-16 text-xs text-gray-400" />}
                    </div>
                    <input aria-label={`Amount ${i + 1}`} type="number" min="0" step="0.01" placeholder="₹ Amount"
                      value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value })}
                      className="w-24 rounded-lg border border-gray-200 px-2 py-2 text-sm" />
                    <button type="button" onClick={() => removeRow(i)} aria-label="Remove row"
                      className="rounded-lg px-2 py-1 text-gray-400 hover:bg-gray-100 hover:text-red-500">×</button>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between">
              <button type="button" onClick={addRow} className="text-sm font-semibold text-blue-600 hover:underline">+ Add item</button>
              <div className="text-sm font-black text-gray-900">Total ₹{rowsTotal.toFixed(2)}</div>
            </div>
          </div>
        )}

        <label className="text-sm font-medium text-gray-700">
          Payment mode
          <select aria-label="Payment mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            {MODES.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
          </select>
        </label>

        {!isDeposit && (
          <div>
            <VendorPicker
              restaurantId={restaurantId}
              label={stockMode ? 'Bought from' : 'Paid to'}
              placeholder={stockMode ? 'Local market / shop' : 'Vendor / party'}
              value={paidTo}
              supplierId={supplierId}
              onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }}
            />
            {creditOn && paymentMode === 'credit' && (
              <p className="mt-1 text-xs text-gray-500">Credit purchases need a saved supplier, so the amount owed has someone to belong to.</p>
            )}
          </div>
        )}

        {!isDeposit && (
          <label className="text-sm font-medium text-gray-700">
            Spent by
            <select aria-label="Spent by" value={spentByStaffId} onChange={(e) => setSpentByStaffId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              <option value="">{defaultSpentByName ? `${defaultSpentByName} (me)` : 'Me'}</option>
              {staffList.map((s) => (
                <option key={s._id} value={String(s._id)}>{s.name || 'Unnamed'}{s.role ? ` · ${s.role}` : ''}</option>
              ))}
            </select>
          </label>
        )}

        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Notes
          <textarea aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </label>

        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Receipt (optional)
          <input aria-label="Receipt" type="file" accept="image/*,application/pdf"
            ref={fileInputRef}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="mt-1 block w-full text-sm" />
        </label>

        <div className="sm:col-span-2">
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : (stockMode ? 'Save & add to stock' : 'Save entry')}</Button>
          {notice && <p className="mt-2 text-sm text-amber-700">{notice}</p>}
        </div>
      </form>
    </Card>
  );
}
