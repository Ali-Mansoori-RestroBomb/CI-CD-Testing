# Expenses & Withdrawal — M3 (slice): Dashboard "Net Today" Card

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a small, un-gated "Net Today" card to the owner dashboard showing today's Sales, Expenses, and Net (Sales − operating Expenses) — the high-value slice of M3 expense-vs-sales analytics.

**Architecture:** Frontend-only — a new `NetTodayCard.jsx` reuses two existing endpoints: `getTodaySummary` (today's revenue) and `expensesSummary` (today's expenses) and computes net client-side. Mounted on `Dashboard.jsx`. No new backend.

**Tech Stack:** React + Tailwind. Tests: vitest + RTL + happy-dom. Run from `client/`.

**Spec:** `docs/superpowers/specs/2026-06-08-expenses-and-withdrawal-design.md` (M3 analytics, net slice). **Reuses:** `client/src/api/todayReport.js` `getTodaySummary` (→ `totals.revenue`), `client/src/api/expenses.js` `expensesSummary` (→ `byType.expense.total`). Deferred: recurring auto-post + Supplier/AP linkage (rest of M3).

**Net definition:** `net = sales − expenses` where `sales = todaySummary.totals.revenue` and `expenses = expensesSummary.byType.expense.total` (operating expenses only; withdrawals/deposits are cash movements, not P&L, so excluded).

---

## File Structure
- `client/src/components/owner/NetTodayCard.jsx` (create) — the card.
- `client/src/components/owner/__tests__/NetTodayCard.test.jsx` (create) — vitest.
- `client/src/pages/owner/Dashboard.jsx` (modify) — mount the card.

---

## Task 1: `NetTodayCard`

**Files:**
- Create: `client/src/components/owner/NetTodayCard.jsx`
- Test: `client/src/components/owner/__tests__/NetTodayCard.test.jsx`

- [ ] **Step 1: Write the failing test**

`client/src/components/owner/__tests__/NetTodayCard.test.jsx`:
```jsx
import { render, screen } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';

vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: vi.fn(() => Promise.resolve({ data: { totals: { revenue: 5000 } } })) }));
vi.mock('../../../api/expenses.js', () => ({ expensesSummary: vi.fn(() => Promise.resolve({ data: { byType: { expense: { total: 1200 } } } })) }));
import NetTodayCard from '../NetTodayCard.jsx';

describe('NetTodayCard', () => {
  it('shows today sales, expenses and net', async () => {
    render(<NetTodayCard restaurantId="r1" />);
    expect(await screen.findByText('₹5,000')).toBeInTheDocument(); // sales
    expect(screen.getByText('₹1,200')).toBeInTheDocument();        // expenses
    expect(screen.getByText('₹3,800')).toBeInTheDocument();        // net = 5000 - 1200
  });

  it('renders nothing-breaking when there is no restaurant', () => {
    const { container } = render(<NetTodayCard restaurantId={undefined} />);
    // no crash; shows the skeleton placeholder (no data fetched)
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/NetTodayCard.test.jsx`
Expected: FAIL — cannot resolve `../NetTodayCard.jsx`.

- [ ] **Step 3: Implement the card**

`client/src/components/owner/NetTodayCard.jsx`:
```jsx
import { useState, useEffect } from 'react';
import { getTodaySummary } from '../../api/todayReport.js';
import { expensesSummary } from '../../api/expenses.js';

const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
function todayStr() {
  return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD (local)
}

export default function NetTodayCard({ restaurantId }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!restaurantId) return undefined;
    let alive = true;
    const t = todayStr();
    Promise.all([
      getTodaySummary(restaurantId),
      expensesSummary(restaurantId, { from: t, to: t }),
    ])
      .then(([report, exp]) => {
        if (!alive) return;
        const sales = report.data?.totals?.revenue || 0;
        const expenses = exp.data?.byType?.expense?.total || 0;
        setData({ sales, expenses, net: sales - expenses });
        setFailed(false);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [restaurantId]);

  if (failed) return null; // operational card — fail quietly
  if (!data) {
    return <div className="mb-6 h-24 animate-pulse rounded-2xl bg-gray-100" />;
  }

  const netPositive = data.net >= 0;
  return (
    <section className="mb-6 grid grid-cols-3 gap-3">
      <Tile label="Sales today" value={formatINR(data.sales)} />
      <Tile label="Expenses today" value={formatINR(data.expenses)} />
      <Tile label="Net" value={formatINR(data.net)} tone={netPositive ? 'good' : 'bad'} />
    </section>
  );
}

function Tile({ label, value, tone }) {
  const valueClass = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700' : 'text-gray-900';
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${valueClass}`}>{value}</p>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/components/owner/__tests__/NetTodayCard.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/NetTodayCard.jsx client/src/components/owner/__tests__/NetTodayCard.test.jsx
git commit -m "feat(expenses): NetTodayCard (today sales vs expenses net)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Mount on the dashboard

**Files:**
- Modify: `client/src/pages/owner/Dashboard.jsx`

- [ ] **Step 1: Mount the card**

In `client/src/pages/owner/Dashboard.jsx`:
(a) Add the import alongside the other component imports (near `import TodayReportCard ...`):
```js
import NetTodayCard from '../../components/owner/NetTodayCard.jsx';
```
(b) Render it immediately BEFORE the `<TodayReportCard ... />` line (so Net sits above the detailed report):
```jsx
        <NetTodayCard restaurantId={restaurantId} />
```
Keep the existing `<TodayReportCard ... />` line unchanged.

- [ ] **Step 2: Verify the build**

Run: `cd client && npx vite build`
Expected: build succeeds (no import/JSX errors; chunk-size warnings fine). Do NOT commit `dist/`.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/Dashboard.jsx
git commit -m "feat(expenses): mount NetTodayCard on the dashboard

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (spec coverage)
- Expense-vs-sales net on the dashboard (today) → Tasks 1–2. ✔
- Reuses existing un-gated endpoints; no new backend; net excludes withdrawals/deposits (operating-only) → Task 1. ✔
- Fails quietly if either fetch errors (operational card) → Task 1. ✔
- **Deferred (rest of M3, by user choice):** recurring auto-post + Supplier/AP linkage.

## Verification
```bash
cd client && npx vitest run src/components/owner/__tests__/NetTodayCard.test.jsx
cd client && npx vite build
```
Manual: open `/dashboard` → a 3-tile row (Sales today / Expenses today / Net, green when positive) sits above Today's report; record a cash expense in the Expenses tab → the Expenses + Net tiles reflect it on next dashboard load.
