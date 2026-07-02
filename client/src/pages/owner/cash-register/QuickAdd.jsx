import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import { createExpense, listExpenseCategories } from '../../../api/expenses.js';
import VendorPicker from '../expenses/VendorPicker.jsx';

const CHIP_CATS = ['Vegetables & Fruits', 'Dairy / Milk', 'Bakery / Bread', 'Groceries / Kirana', 'Beverages'];

export default function QuickAdd({ rid, onAdded }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState(null); // 'expense' | 'withdrawal'
  const [cats, setCats] = useState([]);
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [supplierId, setSupplierId] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listExpenseCategories(rid).then(({ data }) => setCats(data?.categories || [])).catch(() => setCats([]));
  }, [rid]);

  const expenseCats = cats.filter((c) => c.kind === 'expense' && !c.archived);
  // Withdrawal-kind categories are required by the server too, but the quick-add sheet keeps
  // the sheet to just an optional note — auto-pick the default "Owner Withdrawal / Drawings"
  // seeded category (falls back to the first withdrawal-kind category) instead of showing a picker.
  const withdrawalCats = cats.filter((c) => c.kind === 'withdrawal' && !c.archived);
  const defaultWithdrawalCat = withdrawalCats.find((c) => /owner.*withdraw|drawing/i.test(c.name)) || withdrawalCats[0];

  const reset = () => { setAmount(''); setCategoryId(''); setPaidTo(''); setSupplierId(null); setNote(''); setError(''); };
  const close = () => { setMode(null); reset(); };
  const catByName = (n) => expenseCats.find((c) => c.name === n);

  const submit = async () => {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount'); return; }
    const withdrawalCatId = defaultWithdrawalCat?._id;
    if (mode === 'expense' && !categoryId) { setError('Pick a category'); return; }
    if (mode === 'withdrawal' && !withdrawalCatId) { setError('No withdrawal category set up'); return; }
    setSaving(true);
    try {
      await createExpense(rid, {
        type: mode, amount: amt, paymentMode: 'cash',
        category: mode === 'expense' ? categoryId : withdrawalCatId,
        ...(mode === 'expense' ? { paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}) } : {}),
        notes: note.trim(),
      });
      close(); onAdded?.();
    } catch (e) { setError(e.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  return (
    <Card title="Quick add">
      <div className="grid grid-cols-1 gap-2">
        <Button onClick={() => setMode('expense')}>+ Expense</Button>
        <Button variant="secondary" onClick={() => setMode('withdrawal')}>+ Personal use</Button>
        <Button variant="secondary" onClick={() => navigate('/inventory')}>+ Stock purchase</Button>
      </div>

      {mode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={close} aria-hidden />
          <div className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
            <h3 className="mb-3 text-base font-bold">{mode === 'expense' ? 'Add expense' : 'Personal use (cash out)'}</h3>
            {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
            <label className="text-sm font-medium text-gray-700">Amount (₹)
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
