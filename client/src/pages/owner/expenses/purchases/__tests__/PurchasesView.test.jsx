import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PurchasesView from '../PurchasesView.jsx';

const payload = {
  rows: [{ expenseId: 'e1', at: '2026-10-01T06:00:00Z', supplierName: 'Rohit', item: 'Milk', quantity: 10, unit: 'litre', amount: 660, unitPrice: 66, mode: 'credit', creditStatus: 'unpaid', pending: false }],
  total: 1, page: 1, pages: 1,
  summary: [{ item: 'Milk', unit: 'litre', quantity: 10, spend: 660, avgPrice: 66, lastPrice: 66, prevAvgPrice: 62, changePct: 6.45 }],
};

describe('PurchasesView', () => {
  it('loads this month, shows price per unit and the change vs last period', async () => {
    const load = vi.fn(async () => payload);
    render(<PurchasesView load={load} />);
    const priceMatches = await screen.findAllByText('₹66 / litre');
    expect(priceMatches.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('+6.45%')).toBeInTheDocument();
    expect(load.mock.calls[0][0].from).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('switching to Today reloads with today', async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => payload);
    render(<PurchasesView load={load} />);
    await screen.findByText('Milk', { selector: 'td' });
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(load.mock.calls.at(-1)[0].from).toBe(load.mock.calls.at(-1)[0].to));
  });
});
