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
