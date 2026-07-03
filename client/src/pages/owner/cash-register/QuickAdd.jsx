import { useState, useEffect } from 'react';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import axios from '../../../api/axiosInstance.js';
import { createExpense, listExpenseCategories } from '../../../api/expenses.js';
import VendorPicker from '../expenses/VendorPicker.jsx';

const CHIP_CATS = ['Vegetables & Fruits', 'Dairy / Milk', 'Bakery / Bread', 'Groceries / Kirana', 'Beverages'];

export default function QuickAdd({ rid, onAdded }) {
  const [mode, setMode] = useState(null); // 'expense' | 'withdrawal' | 'stock'
  const [cats, setCats] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [supplierId, setSupplierId] = useState(null);
  const [note, setNote] = useState('');
  // stock mode
  const [ingCat, setIngCat] = useState('');      // selected ingredient category (filter)
  const [ingredientId, setIngredientId] = useState('');
  const [qty, setQty] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listExpenseCategories(rid).then(({ data }) => setCats(data?.categories || [])).catch(() => setCats([]));
  }, [rid]);

  // Ingredients are only needed once the stock sheet is opened.
  useEffect(() => {
    if (mode !== 'stock' || !rid || ingredients.length) return;
    axios.get(`/restaurants/${rid}/inventory/ingredients`)
      .then(({ data }) => setIngredients((Array.isArray(data) ? data : (data?.items || data?.ingredients || [])).filter((i) => i && i.name)))
      .catch(() => setIngredients([]));
  }, [mode, rid, ingredients.length]);

  const expenseCats = cats.filter((c) => c.kind === 'expense' && !c.archived);
  const withdrawalCats = cats.filter((c) => c.kind === 'withdrawal' && !c.archived);
  const defaultWithdrawalCat = withdrawalCats.find((c) => /owner.*withdraw|drawing/i.test(c.name)) || withdrawalCats[0];

  // Stock: ingredient categories (from the ingredients themselves) drive the filter chips.
  const ingCategories = [...new Set(ingredients.map((i) => i.category || 'Other'))].sort();
  const filteredIngredients = ingCat ? ingredients.filter((i) => (i.category || 'Other') === ingCat) : ingredients;
  const selectedIng = ingredients.find((i) => String(i._id) === String(ingredientId));

  // Resolve the P&L expense category for a stock purchase without asking: fuzzy-match the
  // ingredient category to an expense category, else fall back to a COGS/raw-material one.
  const resolveStockExpenseCat = () => {
    const ic = (ingCat || selectedIng?.category || '').toLowerCase();
    const byName = expenseCats.find((c) => ic && c.name.toLowerCase().includes(ic.split(/[\s/&]+/)[0]));
    return (byName
      || expenseCats.find((c) => /raw material|grocer|purchase/i.test(c.name))
      || expenseCats.find((c) => c.pnlGroup === 'cogs')
      || expenseCats[0])?._id;
  };

  const reset = () => {
    setAmount(''); setCategoryId(''); setPaidTo(''); setSupplierId(null); setNote('');
    setIngCat(''); setIngredientId(''); setQty(''); setError('');
  };
  const close = () => { setMode(null); reset(); };
  const catByName = (n) => expenseCats.find((c) => c.name === n);

  const submit = async () => {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount'); return; }
    try {
      if (mode === 'stock') {
        if (!ingredientId) { setError('Pick an ingredient'); return; }
        const q = Number(qty);
        if (!Number.isFinite(q) || q <= 0) { setError('Enter how much you bought'); return; }
        const expCat = resolveStockExpenseCat();
        if (!expCat) { setError('No expense category set up'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: 'expense', paymentMode: 'cash', category: expCat,
          paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}),
          inventoryItems: [{ ingredientId, quantity: q, amount: amt }],
        });
      } else {
        const withdrawalCatId = defaultWithdrawalCat?._id;
        if (mode === 'expense' && !categoryId) { setError('Pick a category'); return; }
        if (mode === 'withdrawal' && !withdrawalCatId) { setError('No withdrawal category set up'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: mode, amount: amt, paymentMode: 'cash',
          category: mode === 'expense' ? categoryId : withdrawalCatId,
          ...(mode === 'expense' ? { paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}) } : {}),
          notes: note.trim(),
        });
      }
      close(); onAdded?.();
    } catch (e) { setError(e.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  const title = mode === 'stock' ? 'Stock purchase' : mode === 'expense' ? 'Add expense' : 'Personal use (cash out)';

  return (
    <Card title="Quick add">
      <div className="grid grid-cols-1 gap-2">
        <Button onClick={() => setMode('expense')}>+ Expense</Button>
        <Button variant="secondary" onClick={() => setMode('withdrawal')}>+ Personal use</Button>
        <Button variant="secondary" onClick={() => setMode('stock')}>+ Stock purchase</Button>
      </div>

      {mode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={close} aria-hidden />
          <div className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
            <h3 className="mb-3 text-base font-bold">{title}</h3>
            {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
            <label className="text-sm font-medium text-gray-700">Amount paid (₹)
              <Input type="number" min={0} inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>

            {mode === 'expense' && (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {CHIP_CATS.map((n) => {
                    const c = catByName(n); if (!c) return null;
                    const active = categoryId === c._id;
                    return (
                      <button key={n} type="button" onClick={() => setCategoryId(c._id)}
                        className={`rounded-full px-3 py-1.5 text-sm ${active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{c.name}</button>
                    );
                  })}
                </div>
                <label className="mt-3 block text-sm font-medium text-gray-700">Other category
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <option value="">Select…</option>
                    {expenseCats.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                  </select>
                </label>
                <div className="mt-3">
                  <VendorPicker restaurantId={rid} label="Bought from" value={paidTo} supplierId={supplierId}
                    onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }} />
                </div>
              </>
            )}

            {mode === 'stock' && (
              <>
                {/* ingredient category chips (inventory categories) — filter the ingredient list */}
                {ingCategories.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {ingCategories.map((n) => {
                      const active = ingCat === n;
                      return (
                        <button key={n} type="button"
                          onClick={() => { setIngCat(active ? '' : n); setIngredientId(''); }}
                          className={`rounded-full px-3 py-1.5 text-sm ${active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{n}</button>
                      );
                    })}
                  </div>
                )}
                <label className="mt-3 block text-sm font-medium text-gray-700">Ingredient
                  <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <option value="">{ingredients.length ? 'Select…' : 'Loading…'}</option>
                    {filteredIngredients.map((i) => <option key={i._id} value={String(i._id)}>{i.name}</option>)}
                  </select>
                </label>
                <div className="mt-3 flex items-end gap-2">
                  <label className="flex-1 text-sm font-medium text-gray-700">How much bought
                    <div className="mt-1 flex items-center gap-2">
                      <Input type="number" min={0} step="0.001" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" />
                      <span className="w-12 shrink-0 text-sm text-gray-500">{selectedIng?.unit || ''}</span>
                    </div>
                  </label>
                </div>
                <div className="mt-3">
                  <VendorPicker restaurantId={rid} label="Bought from" value={paidTo} supplierId={supplierId}
                    onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }} />
                </div>
                <p className="mt-2 text-xs text-gray-400">Logs a cash expense and adds {qty && selectedIng ? `${qty} ${selectedIng.unit} of ${selectedIng.name}` : 'the item'} to inventory.</p>
              </>
            )}

            {mode === 'withdrawal' && (
              <label className="mt-3 block text-sm font-medium text-gray-700">Who / what (optional)
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Owner" />
              </label>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>Cancel</Button>
              <Button onClick={submit} loading={saving}>Add</Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
