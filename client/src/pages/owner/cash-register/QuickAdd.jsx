import { useState, useEffect } from 'react';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import axios from '../../../api/axiosInstance.js';
import { createExpense, listExpenseCategories } from '../../../api/expenses.js';
import { listStock } from '../../../api/stockV2.js';
import { resolveCashSource } from './reserveDecision.js';
import VendorPicker from '../expenses/VendorPicker.jsx';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import SearchableSelect from '../../../components/ui/SearchableSelect.jsx';
import { purchaseUnitOptions, convertQuantity } from '../../../utils/unitConvert.js';

// 'credit' (udhaar) intentionally lives only on the Expenses page — the drawer
// quick-add is for money that actually moved right now.
const PAY_MODES = ['cash', 'upi', 'card', 'bank'];

export default function QuickAdd({ rid, onAdded, pettyBalance = null, drawerExpected = null }) {
  const restaurant = useRestaurant();
  const isV2 = restaurant?.flags?.inventoryV2 === true;
  const quickAddCfg = restaurant?.settings?.cashRegister?.quickAdd;
  const showPetty = quickAddCfg?.pettyCash !== false;
  const showSalary = quickAddCfg?.salary === true;
  const [mode, setMode] = useState(null); // 'expense' | 'salary' | 'withdrawal' | 'stock'
  const [cats, setCats] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [categoryId, setCategoryId] = useState('');
  const [isPetty, setIsPetty] = useState(false);
  const [pettyAction, setPettyAction] = useState('spend'); // 'spend' | 'topup'
  const [whatFor, setWhatFor] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [supplierId, setSupplierId] = useState(null);
  const [note, setNote] = useState('');
  // stock mode
  const [ingCat, setIngCat] = useState('');
  const [ingredientId, setIngredientId] = useState('');
  const [qty, setQty] = useState('');
  const [ingUnit, setIngUnit] = useState(''); // entry unit for the purchased qty ('' = ingredient's own unit)
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listExpenseCategories(rid).then(({ data }) => setCats(data?.categories || [])).catch(() => setCats([]));
  }, [rid]);

  // Same v2/legacy split as RecordExpenseForm's stock-purchase picker: Task 8
  // moves IngredientV2 stock on a v2 outlet, so this picker must offer
  // IngredientV2 ids there, or the purchase silently doesn't touch stock.
  useEffect(() => {
    if (mode !== 'stock' || !rid || ingredients.length) return;
    if (isV2) {
      listStock(rid)
        .then(({ data }) => setIngredients((data?.rows || []).map((r) => ({ _id: r._id, name: r.name, unit: r.unit }))))
        .catch(() => setIngredients([]));
      return;
    }
    axios.get(`/restaurants/${rid}/inventory/ingredients`)
      .then(({ data }) => setIngredients((Array.isArray(data) ? data : (data?.items || data?.ingredients || [])).filter((i) => i && i.name)))
      .catch(() => setIngredients([]));
  }, [mode, rid, ingredients.length, isV2]);

  const expenseCats = cats.filter((c) => c.kind === 'expense' && !c.archived);
  // Food / raw-material (COGS) categories belong to "+ Stock purchase" (they hit inventory),
  // so the plain expense picker only shows non-COGS operating expenses (gas, rent, repairs…).
  const generalCats = expenseCats.filter((c) => c.pnlGroup !== 'cogs');
  const pettyCat = expenseCats.find((c) => /petty/i.test(c.name));
  const salaryCat = expenseCats.find((c) => /salar|wage/i.test(c.name));
  const withdrawalCats = cats.filter((c) => c.kind === 'withdrawal' && !c.archived);
  const defaultWithdrawalCat = withdrawalCats.find((c) => /owner.*withdraw|drawing/i.test(c.name)) || withdrawalCats[0];

  const ingCategories = [...new Set(ingredients.map((i) => i.category || 'Other'))].sort();
  const filteredIngredients = ingCat ? ingredients.filter((i) => (i.category || 'Other') === ingCat) : ingredients;
  const selectedIng = ingredients.find((i) => String(i._id) === String(ingredientId));
  // Entry-unit options for the purchase (e.g. ['g','kg']); effective unit defaults
  // to the ingredient's own stock unit until the user picks another.
  const unitOpts = selectedIng ? purchaseUnitOptions(selectedIng.unit) : [];
  const effectiveUnit = ingUnit || selectedIng?.unit || unitOpts[0] || '';

  const resolveStockExpenseCat = () => {
    const ic = (ingCat || selectedIng?.category || '').toLowerCase();
    const byName = expenseCats.find((c) => ic && c.name.toLowerCase().includes(ic.split(/[\s/&]+/)[0]));
    return (byName
      || expenseCats.find((c) => /raw material|grocer|purchase/i.test(c.name))
      || expenseCats.find((c) => c.pnlGroup === 'cogs')
      || expenseCats[0])?._id;
  };

  const reset = () => {
    setAmount(''); setPaymentMode('cash'); setCategoryId(''); setIsPetty(false); setPettyAction('spend'); setWhatFor(''); setPaidTo(''); setSupplierId(null); setNote('');
    setIngCat(''); setIngredientId(''); setQty(''); setIngUnit(''); setError('');
  };
  const close = () => { setMode(null); reset(); };

  const submit = async () => {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount'); return; }
    // Cash EXPENSE saves (stock / expense / salary — not a petty top-up, not a withdrawal) larger
    // than today's drawer ask to be paid from the overall reserve.
    const isTopup = mode === 'expense' && isPetty && pettyAction === 'topup';
    const isExpenseSave = mode === 'stock' || mode === 'salary' || (mode === 'expense' && !isTopup);
    let cashSource = 'drawer';
    if (isExpenseSave) {
      cashSource = resolveCashSource({
        paymentMode, amount: amt, drawerExpected,
        confirm: () => window.confirm(`Today's drawer has ₹${drawerExpected}. Take ₹${amt} from overall cash in hand instead?`),
      });
      if (cashSource === null) return; // owner declined
    }
    try {
      if (mode === 'stock') {
        if (!ingredientId) { setError('Pick an ingredient'); return; }
        const q = Number(qty);
        if (!Number.isFinite(q) || q <= 0) { setError('Enter how much you bought'); return; }
        const expCat = resolveStockExpenseCat();
        if (!expCat) { setError('No expense category set up'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: 'expense', paymentMode, category: expCat, cashSource,
          paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}),
          inventoryItems: [{ ingredientId, quantity: convertQuantity(q, effectiveUnit, selectedIng?.unit), amount: amt }],
        });
      } else if (mode === 'expense' && isPetty && pettyAction === 'topup') {
        if (!pettyCat) { setError('No petty-cash category set up'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: 'deposit', amount: amt, paymentMode: 'cash', category: pettyCat._id,
          subCategory: 'Petty cash top-up', notes: whatFor.trim(),
        });
      } else if (mode === 'expense' || mode === 'salary') {
        const catForSave = mode === 'salary' ? salaryCat?._id : (isPetty && pettyCat ? pettyCat._id : categoryId);
        if (!catForSave) { setError(mode === 'salary' ? 'No salary category set up' : 'Pick a category'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: 'expense', amount: amt, paymentMode, category: catForSave, cashSource,
          subCategory: whatFor.trim(), paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}),
        });
      } else { // withdrawal
        const withdrawalCatId = defaultWithdrawalCat?._id;
        if (!withdrawalCatId) { setError('No withdrawal category set up'); return; }
        setSaving(true);
        await createExpense(rid, {
          type: 'withdrawal', amount: amt, paymentMode, category: withdrawalCatId,
          subCategory: note.trim(), notes: note.trim(),
        });
      }
      close(); onAdded?.();
    } catch (e) { setError(e.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  const title = mode === 'stock' ? 'Stock purchase' : mode === 'salary' ? 'Salary / Wages' : mode === 'expense' ? (isPetty ? 'Petty cash' : 'Add expense') : 'Personal use (money out)';

  return (
    <Card title="Quick add">
      <div className="grid grid-cols-1 gap-2">
        <Button onClick={() => setMode('expense')}>+ Expense</Button>
        {showPetty && (
          <button
            type="button"
            onClick={() => { setIsPetty(true); setMode('expense'); }}
            className="min-h-[44px] w-full rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 transition hover:bg-amber-100"
          >
            + Petty cash
          </button>
        )}
        {showSalary && (
          <button
            type="button"
            onClick={() => setMode('salary')}
            className="min-h-[44px] w-full rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100"
          >
            + Salary / Wages
          </button>
        )}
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

            {!(mode === 'expense' && isPetty && pettyAction === 'topup') && (
            <div className="mt-3">
              <p className="text-sm font-medium text-gray-700">Paid by</p>
              <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label="Payment mode">
                {PAY_MODES.map((m) => {
                  const active = paymentMode === m;
                  return (
                    <button key={m} type="button" role="radio" aria-checked={active}
                      onClick={() => setPaymentMode(m)}
                      className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${active ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                      {m === 'upi' ? 'UPI' : m.charAt(0).toUpperCase() + m.slice(1)}
                    </button>
                  );
                })}
              </div>
              {paymentMode !== 'cash' && (
                <p className="mt-1.5 text-xs text-gray-400">Paid by {paymentMode === 'upi' ? 'UPI' : paymentMode} — won't change cash in drawer; shows under Digital out.</p>
              )}
            </div>
            )}

            {mode === 'expense' && (
              <>
                <label className="mt-3 block text-sm font-medium text-gray-700">What for?
                  <Input value={whatFor} onChange={(e) => setWhatFor(e.target.value)} placeholder="e.g. Gas cylinder, Maggi, cleaning" />
                </label>
                {pettyCat && showPetty && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isPetty}
                        onChange={(e) => setIsPetty(e.target.checked)}
                        className="h-4 w-4 rounded border-amber-300 text-amber-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                        aria-label="This is petty cash"
                      />
                      <span className="text-sm font-semibold text-amber-800">Petty cash</span>
                      {pettyBalance != null && (
                        <span className="ml-auto text-xs font-bold text-amber-800">Fund: ₹{Number(pettyBalance).toLocaleString('en-IN')}</span>
                      )}
                    </label>
                    {isPetty && (
                      <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Petty cash action">
                        {[['spend', 'Spend from fund'], ['topup', 'Add money to fund']].map(([k, label]) => (
                          <button key={k} type="button" role="radio" aria-checked={pettyAction === k}
                            onClick={() => setPettyAction(k)}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${pettyAction === k ? 'bg-amber-600 text-white' : 'bg-white border border-amber-300 text-amber-800 hover:bg-amber-100'}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    {isPetty && pettyAction === 'spend' && pettyBalance != null && Number(amount) > Number(pettyBalance) && (
                      <p className="mt-1.5 text-xs font-semibold text-red-600">More than the petty fund (₹{Number(pettyBalance).toLocaleString('en-IN')}) — top it up first or record as a normal expense.</p>
                    )}
                    {isPetty && pettyAction === 'topup' && (
                      <p className="mt-1.5 text-xs text-amber-700/90">Cash set aside into the petty box — adds to the drawer's deposits.</p>
                    )}
                  </div>
                )}
                {!isPetty && (
                  <label className="mt-3 block text-sm font-medium text-gray-700">Category
                    <SearchableSelect aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
                      <option value="">Select…</option>
                      {generalCats.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                    </SearchableSelect>
                  </label>
                )}
                <div className="mt-3">
                  <VendorPicker restaurantId={rid} label="Paid to" value={paidTo} supplierId={supplierId}
                    onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }} />
                </div>
                <p className="mt-2 text-xs text-gray-400">Buying vegetables / ingredients? Use <b>+ Stock purchase</b> so it also updates inventory.</p>
              </>
            )}

            {mode === 'salary' && (
              <>
                <label className="mt-3 block text-sm font-medium text-gray-700">What for?
                  <Input value={whatFor} onChange={(e) => setWhatFor(e.target.value)} placeholder="e.g. July salary, advance, overtime" />
                </label>
                <label className="mt-3 block text-sm font-medium text-gray-700">Paid to (staff)
                  <Input value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="e.g. Ramesh" />
                </label>
                <p className="mt-2 text-xs text-gray-400">Recorded under the {salaryCat?.name || 'Salary / Wages'} expense category.</p>
              </>
            )}

            {mode === 'stock' && (
              <>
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
                  <SearchableSelect aria-label="Ingredient" value={ingredientId} onChange={(e) => { setIngredientId(e.target.value); setIngUnit(''); }} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <option value="">{ingredients.length ? 'Select…' : 'Loading…'}</option>
                    {filteredIngredients.map((i) => <option key={i._id} value={String(i._id)}>{i.name}</option>)}
                  </SearchableSelect>
                </label>
                <label className="mt-3 block text-sm font-medium text-gray-700">How much bought
                  <div className="mt-1 flex items-center gap-2">
                    <Input type="number" min={0} step="0.001" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" />
                    <select
                      aria-label="Unit"
                      value={effectiveUnit}
                      onChange={(e) => setIngUnit(e.target.value)}
                      disabled={!selectedIng || unitOpts.length <= 1}
                      className="w-24 shrink-0 rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-700 disabled:bg-gray-50 disabled:text-gray-400"
                    >
                      {(unitOpts.length ? unitOpts : [selectedIng?.unit || '']).map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                </label>
                <div className="mt-3">
                  <VendorPicker restaurantId={rid} label="Bought from" value={paidTo} supplierId={supplierId}
                    onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }} />
                </div>
                <p className="mt-2 text-xs text-gray-400">Logs a {paymentMode === 'upi' ? 'UPI' : paymentMode} expense and adds {qty && selectedIng ? `${qty} ${effectiveUnit} of ${selectedIng.name}` : 'the item'} to inventory.</p>
              </>
            )}

            {mode === 'withdrawal' && (
              <label className="mt-3 block text-sm font-medium text-gray-700">Who / what for?
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Owner, nasta, tea" />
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
