# Expenses & Withdrawal — M1 Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the owner "Expenses & Withdrawal" tab (Record form + filterable Ledger with summary totals) on top of the M1 backend, so owners/managers/cashiers can add and review expenses, withdrawals, and deposits.

**Architecture:** A new lazy-free route `/expenses` under `OwnerLayout`, rendered by `ExpensesPage` which composes two views — `RecordExpenseForm` (add an entry, optional receipt upload) and `ExpenseLedger` (summary tiles + filterable, paginated list with void). All data flows through a new `client/src/api/expenses.js` axios module hitting the M1 endpoints. Un-gated (no `hasPlanFeature` check); the sidebar entry is role-scoped to owner/manager/cashier.

**Tech Stack:** React + Vite + Tailwind + Zustand (`useAuthStore`). Tests: vitest + @testing-library/react + happy-dom (already configured via `client/vitest.config.js`). Run client commands from `client/`.

**Spec:** `docs/superpowers/specs/2026-06-08-expenses-and-withdrawal-design.md`. **Backend it consumes:** `docs/superpowers/plans/2026-06-08-expenses-m1-backend.md` (already built). This plan = milestone M1, frontend.

**Backend contract (already live):**
- `GET /restaurants/:rid/expenses` → `{ expenses:[{_id,type,amount,occurredAt,category:{_id,name,kind}|null,paymentMode,paidTo,spentBy:{name},approval:{status},voided:{isVoided},receiptUrl,notes}], total, page, pages }` (filters: `from,to,type,category,paymentMode,spentBy,page,limit`)
- `GET /restaurants/:rid/expenses/summary?from&to&type` → `{ total, count, byType:{[t]:{total,count}}, byMode:{[m]:{total,count}}, byCategory:[{categoryId,name,total,count}], bySpentBy:[{staffId,name,total,count}] }`
- `POST /restaurants/:rid/expenses` body `{ type, amount, occurredAt?, category?, paymentMode, paidTo?, spentBy?:{name,staffId?}, notes?, receiptUrl? }` → 201 expense
- `POST /restaurants/:rid/expenses/:id/void` body `{ reason }`
- `GET /restaurants/:rid/expenses/categories` → `{ categories:[{_id,name,kind,restaurantId,archived}] }`
- `POST /restaurants/:rid/expenses/categories` body `{ name, kind }` → 201 (409 on dup)
- `POST /restaurants/:rid/expenses/receipt` (multipart `file`) → `{ url }`

Enums: `type ∈ {expense,withdrawal,deposit}`, `paymentMode ∈ {cash,upi,card,bank,credit}`, category `kind ∈ {expense,withdrawal}`.

---

## File Structure

- `client/src/api/expenses.js` (create) — axios wrappers for every endpoint above.
- `client/src/pages/owner/expenses/ExpensesPage.jsx` (create) — tab shell: header + Record/Ledger toggle; loads categories once; bumps a `refreshKey` after a create.
- `client/src/pages/owner/expenses/RecordExpenseForm.jsx` (create) — add-entry form (+ optional receipt upload).
- `client/src/pages/owner/expenses/ExpenseLedger.jsx` (create) — summary tiles + filterable list + void.
- `client/src/pages/owner/expenses/__tests__/*.test.jsx` (create) — one per component + the api.
- `client/src/layouts/OwnerLayout.jsx` (modify) — add the nav tab.
- `client/src/App.jsx` (modify) — register the route.

Helpers shared across the views (define inline in each file that needs them, kept tiny):
- `formatINR(n)` → `₹${Number(n||0).toLocaleString('en-IN')}`
- `TYPES = ['expense','withdrawal','deposit']`, `MODES = ['cash','upi','card','bank','credit']`

---

## Task 1: API client `expenses.js`

**Files:**
- Create: `client/src/api/expenses.js`
- Test: `client/src/api/__tests__/expenses.test.js`

- [ ] **Step 1: Write the failing test**

`client/src/api/__tests__/expenses.test.js`:
```js
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import * as api from '../expenses.js';

describe('expenses api client', () => {
  beforeEach(() => { axios.get.mockClear(); axios.post.mockClear(); });

  it('listExpenses GETs with params', async () => {
    await api.listExpenses('r1', { type: 'expense', page: 2 });
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses', { params: { type: 'expense', page: 2 } });
  });
  it('expensesSummary GETs summary with params', async () => {
    await api.expensesSummary('r1', { from: '2026-06-01', to: '2026-06-08' });
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/summary', { params: { from: '2026-06-01', to: '2026-06-08' } });
  });
  it('createExpense POSTs the body', async () => {
    await api.createExpense('r1', { type: 'expense', amount: 100 });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses', { type: 'expense', amount: 100 });
  });
  it('voidExpense POSTs a reason', async () => {
    await api.voidExpense('r1', 'e9', 'dupe');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/void', { reason: 'dupe' });
  });
  it('listExpenseCategories GETs categories', async () => {
    await api.listExpenseCategories('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/categories');
  });
  it('createExpenseCategory POSTs name+kind', async () => {
    await api.createExpenseCategory('r1', { name: 'Gas', kind: 'expense' });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/categories', { name: 'Gas', kind: 'expense' });
  });
  it('uploadReceipt POSTs multipart FormData', async () => {
    const file = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
    await api.uploadReceipt('r1', file);
    const [url, body, cfg] = axios.post.mock.calls[0];
    expect(url).toBe('/restaurants/r1/expenses/receipt');
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('file')).toBe(file);
    expect(cfg.headers['Content-Type']).toBe('multipart/form-data');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/api/__tests__/expenses.test.js`
Expected: FAIL — `Failed to resolve import "../expenses.js"`.

- [ ] **Step 3: Implement the client**

`client/src/api/expenses.js`:
```js
import axios from './axiosInstance.js';

export function listExpenses(restaurantId, params = {}) {
  return axios.get(`/restaurants/${restaurantId}/expenses`, { params });
}
export function getExpense(restaurantId, id) {
  return axios.get(`/restaurants/${restaurantId}/expenses/${id}`);
}
export function expensesSummary(restaurantId, params = {}) {
  return axios.get(`/restaurants/${restaurantId}/expenses/summary`, { params });
}
export function createExpense(restaurantId, body) {
  return axios.post(`/restaurants/${restaurantId}/expenses`, body);
}
export function voidExpense(restaurantId, id, reason) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/void`, { reason });
}
export function listExpenseCategories(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/categories`);
}
export function createExpenseCategory(restaurantId, body) {
  return axios.post(`/restaurants/${restaurantId}/expenses/categories`, body);
}
export function archiveExpenseCategory(restaurantId, id) {
  return axios.post(`/restaurants/${restaurantId}/expenses/categories/${id}/archive`);
}
export function uploadReceipt(restaurantId, file) {
  const fd = new FormData();
  fd.append('file', file);
  return axios.post(`/restaurants/${restaurantId}/expenses/receipt`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/api/__tests__/expenses.test.js`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/api/expenses.js client/src/api/__tests__/expenses.test.js
git commit -m "feat(expenses): client api module for the expenses endpoints

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `RecordExpenseForm`

**Files:**
- Create: `client/src/pages/owner/expenses/RecordExpenseForm.jsx`
- Test: `client/src/pages/owner/expenses/__tests__/RecordExpenseForm.test.jsx`

- [ ] **Step 1: Write the failing test**

`client/src/pages/owner/expenses/__tests__/RecordExpenseForm.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  createExpense: vi.fn(() => Promise.resolve({ data: { _id: 'e1' } })),
  uploadReceipt: vi.fn(() => Promise.resolve({ data: { url: 'https://cdn/r.jpg' } })),
}));
import { createExpense, uploadReceipt } from '../../../../api/expenses.js';
import RecordExpenseForm from '../RecordExpenseForm.jsx';

const CATEGORIES = [
  { _id: 'c1', name: 'Rent', kind: 'expense' },
  { _id: 'c2', name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' },
];

describe('RecordExpenseForm', () => {
  beforeEach(() => { createExpense.mockClear(); uploadReceipt.mockClear(); });

  it('blocks submit with no amount', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/enter an amount/i)).toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('requires a category for an expense', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '500' } });
    // category left unset
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/choose a category/i)).toBeInTheDocument();
    expect(createExpense).not.toHaveBeenCalled();
  });

  it('submits a valid expense (defaults spentBy to the current user)', async () => {
    const onCreated = vi.fn();
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText(/category/i), { target: { value: 'c1' } });
    fireEvent.change(screen.getByLabelText(/paid to/i), { target: { value: 'Landlord' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    const [rid, body] = createExpense.mock.calls[0];
    expect(rid).toBe('r1');
    expect(body).toMatchObject({ type: 'expense', amount: 500, category: 'c1', paymentMode: 'cash', paidTo: 'Landlord' });
    expect(body.spentBy).toMatchObject({ name: 'Mary' });
    expect(onCreated).toHaveBeenCalled();
  });

  it('hides the category field for a deposit', async () => {
    render(<RecordExpenseForm restaurantId="r1" categories={CATEGORIES} defaultSpentByName="Mary" onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'deposit' } });
    expect(screen.queryByLabelText(/category/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    expect(createExpense.mock.calls[0][1]).toMatchObject({ type: 'deposit', amount: 200 });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/RecordExpenseForm.test.jsx`
Expected: FAIL — cannot resolve `../RecordExpenseForm.jsx`.

- [ ] **Step 3: Implement the form**

`client/src/pages/owner/expenses/RecordExpenseForm.jsx`:
```jsx
import { useState } from 'react';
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

export default function RecordExpenseForm({ restaurantId, categories, defaultSpentByName, onCreated }) {
  const [type, setType] = useState('expense');
  const [amount, setAmount] = useState('');
  const [occurredAt, setOccurredAt] = useState(todayStr());
  const [categoryId, setCategoryId] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [paidTo, setPaidTo] = useState('');
  const [spentByName, setSpentByName] = useState(defaultSpentByName || '');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const needsCategory = type === 'expense' || type === 'withdrawal';
  const categoryKind = type === 'withdrawal' ? 'withdrawal' : 'expense';
  const visibleCategories = (categories || []).filter((c) => c.kind === categoryKind && !c.archived);

  const reset = () => {
    setAmount(''); setPaidTo(''); setNotes(''); setFile(null); setCategoryId('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount greater than 0'); return; }
    if (needsCategory && !categoryId) { setError('Choose a category'); return; }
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
        paidTo: paidTo.trim(),
        spentBy: { name: spentByName.trim() },
        notes: notes.trim(),
        receiptUrl,
      };
      if (needsCategory) body.category = categoryId;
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
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-gray-700">
          Type
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            {TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
          </select>
        </label>

        <Input label="Amount (₹)" name="amount" type="number" min="0" step="0.01"
          value={amount} onChange={(e) => setAmount(e.target.value)} />

        <Input label="Date" name="occurredAt" type="date" max={todayStr()}
          value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />

        {needsCategory && (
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

        <Input label="Paid to" name="paidTo" value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="Vendor / party" />
        <Input label="Spent by" name="spentBy" value={spentByName} onChange={(e) => setSpentByName(e.target.value)} />

        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Notes
          <textarea aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </label>

        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Receipt (optional)
          <input aria-label="Receipt" type="file" accept="image/*,application/pdf"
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/RecordExpenseForm.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/expenses/RecordExpenseForm.jsx client/src/pages/owner/expenses/__tests__/RecordExpenseForm.test.jsx
git commit -m "feat(expenses): RecordExpenseForm (add entry + receipt upload)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: `ExpenseLedger`

**Files:**
- Create: `client/src/pages/owner/expenses/ExpenseLedger.jsx`
- Test: `client/src/pages/owner/expenses/__tests__/ExpenseLedger.test.jsx`

- [ ] **Step 1: Write the failing test**

`client/src/pages/owner/expenses/__tests__/ExpenseLedger.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  listExpenses: vi.fn(),
  expensesSummary: vi.fn(),
  voidExpense: vi.fn(() => Promise.resolve({ data: {} })),
}));
import { listExpenses, expensesSummary, voidExpense } from '../../../../api/expenses.js';
import ExpenseLedger from '../ExpenseLedger.jsx';

const LIST = {
  data: {
    expenses: [
      { _id: 'e1', type: 'expense', amount: 800, occurredAt: '2026-06-08T05:00:00.000Z', category: { name: 'Rent' }, paymentMode: 'cash', paidTo: 'Landlord', spentBy: { name: 'Mary' }, approval: { status: 'approved' }, voided: { isVoided: false } },
    ],
    total: 1, page: 1, pages: 1,
  },
};
const SUMMARY = { data: { total: 800, count: 1, byType: { expense: { total: 800, count: 1 } }, byMode: { cash: { total: 800, count: 1 } }, byCategory: [{ name: 'Rent', total: 800, count: 1 }], bySpentBy: [{ name: 'Mary', total: 800, count: 1 }] } };

describe('ExpenseLedger', () => {
  beforeEach(() => {
    listExpenses.mockReset().mockResolvedValue(LIST);
    expensesSummary.mockReset().mockResolvedValue(SUMMARY);
    voidExpense.mockClear();
  });

  it('renders the summary total and a ledger row', async () => {
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    expect(await screen.findByText(/₹800/)).toBeInTheDocument(); // total tile
    expect(screen.getByText('Rent')).toBeInTheDocument();
    expect(screen.getByText('Mary')).toBeInTheDocument();
  });

  it('refetches when a filter changes', async () => {
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    await screen.findByText('Rent');
    const before = listExpenses.mock.calls.length;
    fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'withdrawal' } });
    await waitFor(() => expect(listExpenses.mock.calls.length).toBeGreaterThan(before));
    expect(listExpenses.mock.calls.at(-1)[1]).toMatchObject({ type: 'withdrawal' });
  });

  it('voids a row after confirm', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ExpenseLedger restaurantId="r1" refreshKey={0} />);
    await screen.findByText('Rent');
    fireEvent.click(screen.getByRole('button', { name: /void/i }));
    await waitFor(() => expect(voidExpense).toHaveBeenCalledWith('r1', 'e1', expect.any(String)));
    window.confirm.mockRestore();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ExpenseLedger.test.jsx`
Expected: FAIL — cannot resolve `../ExpenseLedger.jsx`.

- [ ] **Step 3: Implement the ledger**

`client/src/pages/owner/expenses/ExpenseLedger.jsx`:
```jsx
import { useState, useEffect, useCallback } from 'react';
import { listExpenses, expensesSummary, voidExpense } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Alert from '../../../components/ui/Alert.jsx';

const TYPES = ['expense', 'withdrawal', 'deposit'];
const MODES = ['cash', 'upi', 'card', 'bank', 'credit'];
const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); } catch { return ''; } };

export default function ExpenseLedger({ restaurantId, refreshKey }) {
  const [filters, setFilters] = useState({ from: '', to: '', type: '', paymentMode: '' });
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const params = useCallback(() => {
    const p = {};
    if (filters.from) p.from = filters.from;
    if (filters.to) p.to = filters.to;
    if (filters.type) p.type = filters.type;
    if (filters.paymentMode) p.paymentMode = filters.paymentMode;
    return p;
  }, [filters]);

  const fetchAll = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const p = params();
      const [list, sum] = await Promise.all([
        listExpenses(restaurantId, p),
        expensesSummary(restaurantId, p),
      ]);
      setRows(list.data?.expenses || []);
      setSummary(sum.data || null);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load the ledger');
    } finally {
      setLoading(false);
    }
  }, [restaurantId, params]);

  useEffect(() => { fetchAll(); }, [fetchAll, refreshKey]);

  const onVoid = async (id) => {
    if (!window.confirm('Void this entry? This cannot be undone.')) return;
    try {
      await voidExpense(restaurantId, id, 'voided from ledger');
      fetchAll();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not void the entry');
    }
  };

  const setFilter = (k, v) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Total out" value={summary ? formatINR(summary.total) : '—'} />
        <Tile label="Expenses" value={summary ? formatINR(summary.byType?.expense?.total || 0) : '—'} />
        <Tile label="Withdrawals" value={summary ? formatINR(summary.byType?.withdrawal?.total || 0) : '—'} />
        <Tile label="Entries" value={summary ? String(summary.count || 0) : '—'} />
      </div>

      <Card title="Ledger">
        <div className="mb-3 flex flex-wrap gap-2">
          <input aria-label="From" type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          <input aria-label="To" type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          <select aria-label="Type" value={filters.type} onChange={(e) => setFilter('type', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm">
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Payment mode" value={filters.paymentMode} onChange={(e) => setFilter('paymentMode', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm">
            <option value="">All modes</option>
            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        {error && <Alert variant="error" className="mb-3">{error}</Alert>}

        {loading && !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Loading…</p>
        ) : !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">No entries for this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500">
                  <th className="py-2">Date</th><th>Type</th><th>Category</th><th>Paid to</th><th>By</th><th>Mode</th><th className="text-right">Amount</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id} className="border-t border-gray-100">
                    <td className="py-2">{fmtDate(r.occurredAt)}</td>
                    <td className="capitalize">{r.type}</td>
                    <td>{r.category?.name || '—'}</td>
                    <td>{r.paidTo || '—'}</td>
                    <td>{r.spentBy?.name || '—'}</td>
                    <td className="uppercase">{r.paymentMode}</td>
                    <td className="text-right font-medium">{formatINR(r.amount)}</td>
                    <td className="text-right">
                      <button type="button" onClick={() => onVoid(r._id)} className="text-xs text-rose-600 hover:underline">Void</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Tile({ label, value }) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ExpenseLedger.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/expenses/ExpenseLedger.jsx client/src/pages/owner/expenses/__tests__/ExpenseLedger.test.jsx
git commit -m "feat(expenses): ExpenseLedger (summary tiles + filterable list + void)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: `ExpensesPage` (tab shell)

**Files:**
- Create: `client/src/pages/owner/expenses/ExpensesPage.jsx`
- Test: `client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`

- [ ] **Step 1: Write the failing test**

`client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`:
```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', name: 'Mary', role: 'manager' } }) }));
vi.mock('../../../../api/expenses.js', () => ({
  listExpenseCategories: vi.fn(() => Promise.resolve({ data: { categories: [{ _id: 'c1', name: 'Rent', kind: 'expense' }] } })),
  listExpenses: vi.fn(() => Promise.resolve({ data: { expenses: [], total: 0, page: 1, pages: 0 } })),
  expensesSummary: vi.fn(() => Promise.resolve({ data: { total: 0, count: 0, byType: {}, byMode: {}, byCategory: [], bySpentBy: [] } })),
  createExpense: vi.fn(() => Promise.resolve({ data: {} })),
  uploadReceipt: vi.fn(), voidExpense: vi.fn(),
}));
import ExpensesPage from '../ExpensesPage.jsx';

describe('ExpensesPage', () => {
  it('renders the header and both tabs, switches between them', async () => {
    render(<ExpensesPage />);
    expect(await screen.findByText(/Expenses & Withdrawal/i)).toBeInTheDocument();
    // default = Record view shows the form's Save button
    expect(screen.getByRole('button', { name: /save entry/i })).toBeInTheDocument();
    // switch to Ledger
    fireEvent.click(screen.getByRole('button', { name: /ledger/i }));
    expect(await screen.findByText(/Total out/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`
Expected: FAIL — cannot resolve `../ExpensesPage.jsx`.

- [ ] **Step 3: Implement the page**

`client/src/pages/owner/expenses/ExpensesPage.jsx`:
```jsx
import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { listExpenseCategories } from '../../../api/expenses.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import RecordExpenseForm from './RecordExpenseForm.jsx';
import ExpenseLedger from './ExpenseLedger.jsx';

export default function ExpensesPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [tab, setTab] = useState('record');
  const [categories, setCategories] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadCategories = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const res = await listExpenseCategories(restaurantId);
      setCategories(res.data?.categories || []);
    } catch {
      setCategories([]);
    }
  }, [restaurantId]);

  useEffect(() => { loadCategories(); }, [loadCategories]);

  const onCreated = () => {
    setRefreshKey((k) => k + 1);
    setTab('ledger');
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Expenses & Withdrawal" description="Record expenses, withdrawals and deposits, and review your money-out ledger." />

      <div className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
        <TabBtn active={tab === 'record'} onClick={() => setTab('record')}>Record</TabBtn>
        <TabBtn active={tab === 'ledger'} onClick={() => setTab('ledger')}>Ledger</TabBtn>
      </div>

      {tab === 'record' ? (
        <RecordExpenseForm
          restaurantId={restaurantId}
          categories={categories}
          defaultSpentByName={user?.name || ''}
          onCreated={onCreated}
        />
      ) : (
        <ExpenseLedger restaurantId={restaurantId} refreshKey={refreshKey} />
      )}
    </div>
  );
}

function TabBtn({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-4 py-1.5 text-sm font-medium ${active ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-600'}`}
    >
      {children}
    </button>
  );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`
Expected: PASS (1 test). Also re-run the other two component tests to confirm no breakage:
`cd client && npx vitest run src/pages/owner/expenses/__tests__/`

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/expenses/ExpensesPage.jsx client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx
git commit -m "feat(expenses): ExpensesPage tab shell (Record + Ledger)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Wire the nav tab + route

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx`
- Modify: `client/src/App.jsx`

- [ ] **Step 1: Add the sidebar entry**

In `client/src/layouts/OwnerLayout.jsx`, find the Business section link list (the one containing `{ to: '/shift-reports', label: 'Shift Reports', ... }`). Add this entry immediately AFTER the Shift Reports line (un-gated — no `feature` key — and role-scoped to include cashier):
```js
    { to: '/expenses', label: 'Expenses & Withdrawal', roles: ['owner', 'manager', 'cashier'] },
```

- [ ] **Step 2: Register the route**

In `client/src/App.jsx`, add the import alongside the other owner-page imports (top of file, near the other `pages/owner/...` imports):
```js
import ExpensesPage from './pages/owner/expenses/ExpensesPage.jsx';
```
And add the route inside the `<Route path="/" element={<OwnerLayout />}>` block, next to the other owner routes (e.g. after the `shift-reports` route if present, otherwise alongside `orders`):
```jsx
          <Route path="expenses" element={<ExpensesPage />} />
```

- [ ] **Step 3: Verify the build**

Run: `cd client && npx vite build`
Expected: build succeeds (no import/JSX errors; chunk-size warnings are fine). Do NOT commit the `dist/` output.

- [ ] **Step 4: Commit**

```bash
git add client/src/layouts/OwnerLayout.jsx client/src/App.jsx
git commit -m "feat(expenses): add Expenses & Withdrawal nav tab + route

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (spec coverage)

- New **"Expenses & Withdrawal" tab** (un-gated, owner/manager/cashier) → Tasks 4–5. ✔
- **Record** expense/withdrawal/deposit with category (incl. Miscellaneous), payment mode, paid-to, **spent-by**, notes, receipt → Task 2. ✔
- Category hidden for deposit; category list filtered by type kind → Task 2. ✔
- **Ledger** filterable (date/type/mode) list + **summary tiles** (total / expenses / withdrawals / count) + void → Task 3. ✔
- Reuses the live M1 API + UI primitives + `useAuthStore` patterns → Tasks 1–4. ✔
- **Deferred (correctly out of this plan):** approvals queue + cash-drawer reconciliation (M2), custom-category management UI / staff picker dropdown / receipt thumbnail / pagination controls (M1.5/M2), recurring + analytics (M3).

## Verification

```bash
cd client && npx vitest run src/api/__tests__/expenses.test.js src/pages/owner/expenses/__tests__/
cd client && npx vite build
```
Then manual: `cd client && npm run dev`, log in as owner/manager/cashier, open the sidebar **"Expenses & Withdrawal"** → add an expense (cash, category Rent, paid-to, receipt) → it appears in the Ledger with the right "by who" and totals; switch type to Deposit and confirm the category field disappears; void a row and confirm it leaves the list.
