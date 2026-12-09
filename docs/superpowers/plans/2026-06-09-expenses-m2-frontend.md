# Expenses & Withdrawal — M2 Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface M2 in the UI: an owner-only Approvals tab (pending queue + approve/reject + threshold setting) in the Expenses page, and an opening-float + cash-netting view in the (Growth+) Shift Reports day-end close.

**Architecture:** Extend `client/src/api/expenses.js` with the M2 endpoints; new `ApprovalsPanel.jsx` (in the expenses page tree) consumes them and is mounted as a third tab in `ExpensesPage` shown only to owners; `ShiftReportsPage` gains an opening-float input on the close form and displays the new cash breakdown (opening float + cash expenses/withdrawals/pay-ins) the M2 backend now returns.

**Tech Stack:** React + Vite + Tailwind + Zustand. Tests: vitest + @testing-library/react + happy-dom. Run from `client/`.

**Spec:** `docs/superpowers/specs/2026-06-08-expenses-and-withdrawal-design.md` (M2). **Backend (already built):** `2026-06-09-expenses-m2-backend.md` — `GET /expenses/pending`, `POST /expenses/:id/approve|reject`, `GET|PUT /expenses/settings`, and `closeShift` now accepts `openingFloat`/`denominations` + returns `paymentSummary.cash.{expenses,withdrawals,payIns}` + `openingFloat`.

**Out of scope (deferred):** Fast-POS petty-cash quick-entry button (cashiers can already use the Record tab); denomination-count UI (the close form takes a single counted total for M2). M3 = recurring + AP + analytics.

---

## File Structure

- `client/src/api/expenses.js` (modify) — add `listPending`, `approveExpense`, `rejectExpense`, `getExpenseSettings`, `updateExpenseSettings`.
- `client/src/api/__tests__/expenses.test.js` (modify) — assert the new URLs.
- `client/src/pages/owner/expenses/ApprovalsPanel.jsx` (create) — pending queue + threshold settings.
- `client/src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx` (create).
- `client/src/pages/owner/expenses/ExpensesPage.jsx` (modify) — owner-only Approvals tab.
- `client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx` (modify) — owner-sees-Approvals test.
- `client/src/pages/owner/ShiftReportsPage.jsx` (modify) — opening-float input + cash breakdown display.

---

## Task 1: API client additions

**Files:**
- Modify: `client/src/api/expenses.js`
- Test: `client/src/api/__tests__/expenses.test.js`

- [ ] **Step 1: Write the failing tests (append to the existing describe block)**

In `client/src/api/__tests__/expenses.test.js`, add inside `describe('expenses api client', ...)`:
```js
  it('listPending GETs the pending queue', async () => {
    await api.listPending('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/pending');
  });
  it('approveExpense POSTs approve with a note', async () => {
    await api.approveExpense('r1', 'e9', 'ok');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/approve', { note: 'ok' });
  });
  it('rejectExpense POSTs reject with a note', async () => {
    await api.rejectExpense('r1', 'e9', 'no');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/reject', { note: 'no' });
  });
  it('getExpenseSettings GETs settings', async () => {
    await api.getExpenseSettings('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/settings');
  });
  it('updateExpenseSettings PUTs settings', async () => {
    await api.updateExpenseSettings('r1', { approvalThreshold: 3000 });
    expect(axios.put).toHaveBeenCalledWith('/restaurants/r1/expenses/settings', { approvalThreshold: 3000 });
  });
```
Also add `put` to the mocked axios object at the top of the file — change the `vi.mock('../axiosInstance.js', ...)` default to include `put: vi.fn(() => Promise.resolve({ data: {} }))`, and add `axios.put.mockClear();` to the existing `beforeEach`.

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/api/__tests__/expenses.test.js`
Expected: FAIL — `api.listPending` etc. are not functions.

- [ ] **Step 3: Add the functions to `client/src/api/expenses.js`**

Append:
```js
export function listPending(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/pending`);
}
export function approveExpense(restaurantId, id, note) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/approve`, { note });
}
export function rejectExpense(restaurantId, id, note) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/reject`, { note });
}
export function getExpenseSettings(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/settings`);
}
export function updateExpenseSettings(restaurantId, body) {
  return axios.put(`/restaurants/${restaurantId}/expenses/settings`, body);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/api/__tests__/expenses.test.js`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/api/expenses.js client/src/api/__tests__/expenses.test.js
git commit -m "feat(expenses): client api for approvals + settings endpoints

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `ApprovalsPanel` + Approvals tab

**Files:**
- Create: `client/src/pages/owner/expenses/ApprovalsPanel.jsx`
- Test: `client/src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx`
- Modify: `client/src/pages/owner/expenses/ExpensesPage.jsx`
- Modify: `client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`

- [ ] **Step 1: Write the failing ApprovalsPanel test**

`client/src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/expenses.js', () => ({
  listPending: vi.fn(),
  getExpenseSettings: vi.fn(),
  approveExpense: vi.fn(() => Promise.resolve({ data: {} })),
  rejectExpense: vi.fn(() => Promise.resolve({ data: {} })),
  updateExpenseSettings: vi.fn(() => Promise.resolve({ data: { approvalThreshold: 3000 } })),
}));
import { listPending, getExpenseSettings, approveExpense, updateExpenseSettings } from '../../../../api/expenses.js';
import ApprovalsPanel from '../ApprovalsPanel.jsx';

const PENDING = { data: { expenses: [
  { _id: 'e1', type: 'expense', amount: 5000, category: { name: 'Rent' }, paidTo: 'Landlord', spentBy: { name: 'Mary' }, occurredAt: '2026-06-08T05:00:00.000Z' },
] } };

describe('ApprovalsPanel', () => {
  beforeEach(() => {
    listPending.mockReset().mockResolvedValue(PENDING);
    getExpenseSettings.mockReset().mockResolvedValue({ data: { approvalThreshold: 2000 } });
    approveExpense.mockClear();
    updateExpenseSettings.mockClear();
  });

  it('lists pending entries and the current threshold', async () => {
    render(<ApprovalsPanel restaurantId="r1" />);
    expect(await screen.findByText(/₹5,000/)).toBeInTheDocument();
    expect(screen.getByText('Rent')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2000')).toBeInTheDocument(); // threshold input
  });

  it('approves an entry and removes it from the list', async () => {
    render(<ApprovalsPanel restaurantId="r1" />);
    await screen.findByText('Rent');
    fireEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() => expect(approveExpense).toHaveBeenCalledWith('r1', 'e1'));
    await waitFor(() => expect(screen.queryByText('Rent')).not.toBeInTheDocument());
  });

  it('saves a new threshold', async () => {
    render(<ApprovalsPanel restaurantId="r1" />);
    await screen.findByDisplayValue('2000');
    fireEvent.change(screen.getByLabelText(/threshold/i), { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(updateExpenseSettings).toHaveBeenCalledWith('r1', { approvalThreshold: 3000 }));
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx`
Expected: FAIL — cannot resolve `../ApprovalsPanel.jsx`.

- [ ] **Step 3: Implement `ApprovalsPanel.jsx`**

`client/src/pages/owner/expenses/ApprovalsPanel.jsx`:
```jsx
import { useState, useEffect, useCallback } from 'react';
import { listPending, approveExpense, rejectExpense, getExpenseSettings, updateExpenseSettings } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';

const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); } catch { return ''; } };

export default function ApprovalsPanel({ restaurantId }) {
  const [rows, setRows] = useState([]);
  const [threshold, setThreshold] = useState('');
  const [savedThreshold, setSavedThreshold] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const [pending, settings] = await Promise.all([listPending(restaurantId), getExpenseSettings(restaurantId)]);
      setRows(pending.data?.expenses || []);
      const t = settings.data?.approvalThreshold ?? 2000;
      setSavedThreshold(t);
      setThreshold(String(t));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load approvals');
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  const decide = async (id, kind) => {
    setBusyId(id);
    try {
      if (kind === 'approve') await approveExpense(restaurantId, id);
      else await rejectExpense(restaurantId, id);
      setRows((rs) => rs.filter((r) => r._id !== id));
    } catch (err) {
      setError(err?.response?.data?.error || 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const saveThreshold = async () => {
    const t = Number(threshold);
    if (!Number.isFinite(t) || t < 0) { setError('Threshold must be 0 or more'); return; }
    try {
      const res = await updateExpenseSettings(restaurantId, { approvalThreshold: t });
      setSavedThreshold(res.data?.approvalThreshold ?? t);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save threshold');
    }
  };

  return (
    <div className="space-y-4">
      <Card title="Approval threshold">
        <p className="mb-2 text-sm text-gray-500">Manager/cashier entries at or above this amount need your approval. Owner entries are always auto-approved.</p>
        <div className="flex items-end gap-2">
          <div className="w-40">
            <Input label="Threshold (₹)" name="threshold" type="number" min="0" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </div>
          <Button type="button" onClick={saveThreshold}>Save</Button>
          {savedThreshold != null && <span className="pb-2 text-xs text-gray-400">Current: {formatINR(savedThreshold)}</span>}
        </div>
      </Card>

      <Card title="Pending approvals">
        {error && <Alert variant="error" className="mb-3">{error}</Alert>}
        {loading && !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Loading…</p>
        ) : !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Nothing waiting for approval.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {rows.map((r) => (
              <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="text-sm">
                  <span className="font-semibold">{formatINR(r.amount)}</span>{' '}
                  <span className="capitalize text-gray-600">{r.type}</span>{' · '}
                  <span className="text-gray-600">{r.category?.name || '—'}</span>{' · '}
                  <span className="text-gray-500">{r.paidTo || '—'} · by {r.spentBy?.name || '—'} · {fmtDate(r.occurredAt)}</span>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="secondary" disabled={busyId === r._id} onClick={() => decide(r._id, 'reject')}>Reject</Button>
                  <Button type="button" size="sm" disabled={busyId === r._id} onClick={() => decide(r._id, 'approve')}>Approve</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Wire the owner-only Approvals tab into `ExpensesPage.jsx`**

Replace the body of `ExpensesPage.jsx` from the `return (` onward (keep the imports + hooks above it) so that: it imports `ApprovalsPanel`, computes `const isOwner = user?.role === 'owner';`, renders a third tab button for owners, and switches the body on `tab`. Concretely:

(a) Add the import at the top (after the `ExpenseLedger` import):
```js
import ApprovalsPanel from './ApprovalsPanel.jsx';
```
(b) Add `const isOwner = user?.role === 'owner';` after the `restaurantId` line.
(c) Replace the `return ( ... )` block with:
```jsx
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Expenses & Withdrawal" description="Record expenses, withdrawals and deposits, and review your money-out ledger." />

      <div className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
        <TabBtn active={tab === 'record'} onClick={() => setTab('record')}>Record</TabBtn>
        <TabBtn active={tab === 'ledger'} onClick={() => setTab('ledger')}>Ledger</TabBtn>
        {isOwner && <TabBtn active={tab === 'approvals'} onClick={() => setTab('approvals')}>Approvals</TabBtn>}
      </div>

      {tab === 'record' && (
        <RecordExpenseForm
          restaurantId={restaurantId}
          categories={categories}
          defaultSpentByName={user?.name || ''}
          onCreated={onCreated}
        />
      )}
      {tab === 'ledger' && (
        <ExpenseLedger restaurantId={restaurantId} refreshKey={refreshKey} canManage={['owner', 'manager'].includes(user?.role)} />
      )}
      {tab === 'approvals' && isOwner && (
        <ApprovalsPanel restaurantId={restaurantId} />
      )}
    </div>
  );
```

- [ ] **Step 6: Add an owner test to `ExpensesPage.test.jsx`**

In `client/src/pages/owner/expenses/__tests__/ExpensesPage.test.jsx`, extend the `vi.mock('../../../../api/expenses.js', ...)` factory to also return `listPending: vi.fn(() => Promise.resolve({ data: { expenses: [] } }))`, `getExpenseSettings: vi.fn(() => Promise.resolve({ data: { approvalThreshold: 2000 } }))`, `approveExpense: vi.fn()`, `rejectExpense: vi.fn()`, `updateExpenseSettings: vi.fn()`. Then add this test (the existing manager-role mock stays; this one overrides the auth mock per-test is not possible with a module mock, so add a SECOND describe that mocks the store as owner):

Actually simpler — change the existing `vi.mock('../../../../store/authStore.js', ...)` to role `'owner'` would break the manager assumption. Instead, add the new api functions to the mock (so ApprovalsPanel can mount) and add this test that switches to the Approvals tab. The existing auth mock uses role `'manager'`, so the Approvals tab will NOT show. To test the owner path, override per test by re-mocking is awkward; instead assert the NEGATIVE for manager and add a dedicated owner test file.

Create a new file `client/src/pages/owner/expenses/__tests__/ExpensesPage.owner.test.jsx`:
```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', name: 'Owner', role: 'owner' } }) }));
vi.mock('../../../../api/expenses.js', () => ({
  listExpenseCategories: vi.fn(() => Promise.resolve({ data: { categories: [] } })),
  listExpenses: vi.fn(() => Promise.resolve({ data: { expenses: [], total: 0, page: 1, pages: 0 } })),
  expensesSummary: vi.fn(() => Promise.resolve({ data: { total: 0, count: 0, byType: {}, byMode: {}, byCategory: [], bySpentBy: [] } })),
  createExpense: vi.fn(), uploadReceipt: vi.fn(), voidExpense: vi.fn(),
  listPending: vi.fn(() => Promise.resolve({ data: { expenses: [] } })),
  getExpenseSettings: vi.fn(() => Promise.resolve({ data: { approvalThreshold: 2000 } })),
  approveExpense: vi.fn(), rejectExpense: vi.fn(), updateExpenseSettings: vi.fn(),
}));
import ExpensesPage from '../ExpensesPage.jsx';

describe('ExpensesPage (owner)', () => {
  it('shows the Approvals tab for owners and opens it', async () => {
    render(<ExpensesPage />);
    const approvalsTab = await screen.findByRole('button', { name: /approvals/i });
    fireEvent.click(approvalsTab);
    expect(await screen.findByText(/approval threshold/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing waiting for approval/i)).toBeInTheDocument();
  });
});
```
(Leave the existing `ExpensesPage.test.jsx` — manager role — unchanged; it correctly will NOT show an Approvals tab.)

- [ ] **Step 7: Run the expenses folder tests**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/`
Expected: all PASS (ApprovalsPanel 3, ExpensesPage 1, ExpensesPage.owner 1, ExpenseLedger 4, RecordExpenseForm 5).

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/expenses/ApprovalsPanel.jsx client/src/pages/owner/expenses/ExpensesPage.jsx client/src/pages/owner/expenses/__tests__/ApprovalsPanel.test.jsx client/src/pages/owner/expenses/__tests__/ExpensesPage.owner.test.jsx
git commit -m "feat(expenses): owner Approvals tab (pending queue + approve/reject + threshold)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Shift Reports — opening float + cash netting display

**Files:**
- Modify: `client/src/pages/owner/ShiftReportsPage.jsx`

- [ ] **Step 1: Add the opening-float input + send it on close**

In `client/src/pages/owner/ShiftReportsPage.jsx`:
(a) Add state next to `actualCash`:
```js
  const [openingFloat, setOpeningFloat] = useState('');
```
(b) In the close-shift `axios.post('/restaurants/${restaurantId}/shifts/close', { ... })` body, add `openingFloat`:
```js
      openingFloat: openingFloat !== '' ? Number(openingFloat) : undefined,
```
and reset it on success alongside `setActualCash('')`:
```js
      setOpeningFloat('');
```
(c) In the close form (inside the `{showClose && ( ... )}` block), add an Opening Float field BEFORE the Counted Cash input. Match the existing field markup; add:
```jsx
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Opening float (₹)</label>
              <Input type="number" min={0} value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} placeholder="Cash in the drawer at open (default 0)" />
            </div>
```

- [ ] **Step 2: Show the cash breakdown in the report detail**

In the `{detail && ( ... )}` Card, AFTER the existing Expected/Counted/Variance row, add a breakdown row that renders the new M2 fields:
```jsx
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Opening float</p>
              <p className="text-base font-semibold">₹{(detail.openingFloat || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash expenses</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.expenses || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash withdrawals</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.withdrawals || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash deposits</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.payIns || 0).toLocaleString()}</p>
            </div>
          </div>
```

- [ ] **Step 3: Verify the build**

Run: `cd client && npx vite build`
Expected: build succeeds (no import/JSX errors). (ShiftReportsPage has no unit-test harness; this additive change is build-verified + manually checked in Task verification.) Do NOT commit `dist/`.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/ShiftReportsPage.jsx
git commit -m "feat(expenses): shift close opening float + cash netting breakdown display

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (spec coverage)

- Owner Approvals queue (pending list + approve/reject) → Task 2. ✔
- Configurable approval threshold (owner) → Task 2 (settings card). ✔
- Cash drawer / day-end: opening float on close + the netted cash breakdown displayed → Task 3. ✔
- API client for all M2 endpoints → Task 1. ✔
- Approvals tab owner-only (manager/cashier never see it) → Task 2 (`isOwner` guard). ✔
- **Deferred (correctly out of M2 frontend):** Fast-POS petty-cash quick-entry button; a full denomination-count grid (close form takes the counted total); these are M3/M1.5 nice-to-haves.

## Verification

```bash
cd client && npx vitest run src/api/__tests__/expenses.test.js src/pages/owner/expenses/__tests__/
cd client && npx vite build
```
Then manual: log in as **owner** → Expenses tab → **Approvals** sub-tab → a manager/cashier entry above the threshold appears; Approve/Reject works; change the threshold and save. Then Shift Reports → Close Current Shift → enter an opening float + counted cash → the saved report shows expected cash net of the day's cash expenses/withdrawals plus the breakdown row.
