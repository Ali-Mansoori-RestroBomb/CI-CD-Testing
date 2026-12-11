import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api/expenses.js', () => ({ voidExpense: vi.fn(() => Promise.resolve()) }));

import EntriesList from './EntriesList.jsx';

// 14 sales + 1 plain expense + 1 stock-purchase + 1 personal-use + 1 deposit = 18 entries.
const entries = [
  ...Array.from({ length: 14 }, (_, i) => ({
    id: `s${i}`, kind: 'sale', channel: i % 2 ? 'online' : 'cash', title: `Table ${i}`, amount: 100, at: '2026-07-11T10:00:00Z',
  })),
  { id: 'e1', kind: 'expense', channel: 'cash', title: 'Gas', category: 'Utilities', amount: 700, at: '2026-07-11T09:00:00Z' },
  { id: 'st1', kind: 'expense', channel: 'cash', title: 'Tomatoes', item: { name: 'Tomatoes', quantity: 5, unit: 'kg' }, amount: 400, at: '2026-07-11T08:00:00Z' },
  { id: 'w1', kind: 'withdrawal', channel: 'cash', title: 'Owner draw', amount: 500, at: '2026-07-11T07:00:00Z' },
  { id: 'd1', kind: 'deposit', channel: 'cash', title: 'Cash deposit', amount: 1000, at: '2026-07-11T06:00:00Z' },
];

describe('EntriesList — type filter + pagination', () => {
  it('paginates at 12 rows and reveals the rest on Next', async () => {
    render(<EntriesList entries={entries} creditPOs={[]} rid="r1" canOperate />);
    // First page: 12 sales (Table 0..11), pagination showing 1–12 of 18.
    expect(screen.getByText('Table 0')).toBeInTheDocument();
    expect(screen.getByText('Table 11')).toBeInTheDocument();
    expect(screen.queryByText('Table 12')).not.toBeInTheDocument();
    expect(screen.getByText(/1–12 of 18/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByText('Table 12')).toBeInTheDocument();
    expect(screen.getByText('Gas')).toBeInTheDocument();
    expect(screen.queryByText('Table 0')).not.toBeInTheDocument();
  });

  it('filters to Stock purchase only', async () => {
    render(<EntriesList entries={entries} creditPOs={[]} rid="r1" canOperate />);
    await userEvent.click(screen.getByRole('button', { name: /stock purchase/i }));
    expect(screen.getByText('Tomatoes')).toBeInTheDocument();
    expect(screen.queryByText('Gas')).not.toBeInTheDocument();   // plain expense excluded
    expect(screen.queryByText('Table 0')).not.toBeInTheDocument(); // sales excluded
  });

  it('filters Expense to plain (non-stock) expenses only', async () => {
    render(<EntriesList entries={entries} creditPOs={[]} rid="r1" canOperate />);
    await userEvent.click(screen.getByRole('button', { name: /^expense$/i }));
    expect(screen.getByText('Gas')).toBeInTheDocument();
    expect(screen.queryByText('Tomatoes')).not.toBeInTheDocument(); // stock purchase excluded
  });

  it('filters to Personal use only', async () => {
    render(<EntriesList entries={entries} creditPOs={[]} rid="r1" canOperate />);
    await userEvent.click(screen.getByRole('button', { name: /personal use/i }));
    expect(screen.getByText('Owner draw')).toBeInTheDocument();
    expect(screen.queryByText('Gas')).not.toBeInTheDocument();
  });
});
