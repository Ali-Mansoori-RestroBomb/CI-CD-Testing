import { useState, useRef } from 'react';
import { createExpense, uploadReceipt } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';

const TYPES = ['expense', 'withdrawal', 'deposit'];
const MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

function todayStr() {
  return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD (local)
}

export default function RecordExpenseForm({ restaurantId, categories, staff, defaultSpentByName, onCreated }) {
  const [type, setType] = useState('expense');
  const [amount, setAmount] = useState('');
  const [occurredAt, setOccurredAt] = useState(todayStr());
  const [categoryId, setCategoryId] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [paidTo, setPaidTo] = useState('');
  const [spentByStaffId, setSpentByStaffId] = useState(''); // '' = the person recording (me)
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState(null);
  const fileInputRef = useRef(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // 'deposit' is just cash into the drawer — no category / vendor / spent-by.
  const isDeposit = type === 'deposit';
  const categoryKind = type === 'withdrawal' ? 'withdrawal' : 'expense';
  const visibleCategories = (categories || []).filter((c) => c.kind === categoryKind && !c.archived);
  const staffList = (staff || []).filter((s) => s.isActive !== false);

  const resolveSpentBy = () => {
    if (!spentByStaffId) return { staffId: null, name: (defaultSpentByName || '').trim() };
    const s = staffList.find((x) => String(x._id) === spentByStaffId);
    return { staffId: s?._id || null, name: (s?.name || defaultSpentByName || '').trim() };
  };

  const reset = () => {
    setAmount(''); setPaidTo(''); setNotes(''); setFile(null); setCategoryId('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const onTypeChange = (e) => {
    setType(e.target.value);
    setCategoryId(''); // a category from the previous kind must not carry over
  };

  const submit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setError('');
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount greater than 0'); return; }
    if (!isDeposit && !categoryId) { setError('Choose a category'); return; }
    setSaving(true);
    try {
      let receiptUrl = '';
      if (file) {
        const up = await uploadReceipt(restaurantId, file);
        receiptUrl = up.data?.url || '';
      }
      const body = {
        type,
        amount: amt,
        occurredAt,
        paymentMode,
        notes: notes.trim(),
        receiptUrl,
      };
      if (!isDeposit) {
        body.category = categoryId;
        body.paidTo = paidTo.trim();
        body.spentBy = resolveSpentBy();
      }
      await createExpense(restaurantId, body);
      reset();
      onCreated?.();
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

        <Input label="Amount (₹)" name="amount" type="number" min="0" step="0.01"
          value={amount} onChange={(e) => setAmount(e.target.value)} />

        <Input label="Date" name="occurredAt" type="date" max={todayStr()}
          value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />

        {!isDeposit && (
          <label className="text-sm font-medium text-gray-700">
            Category
            <select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              <option value="">Select…</option>
              {visibleCategories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </select>
          </label>
        )}

        <label className="text-sm font-medium text-gray-700">
          Payment mode
          <select aria-label="Payment mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            {MODES.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
          </select>
        </label>

        {!isDeposit && (
          <Input label="Paid to" name="paidTo" value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="Vendor / party" />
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
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save entry'}</Button>
        </div>
      </form>
    </Card>
  );
}
