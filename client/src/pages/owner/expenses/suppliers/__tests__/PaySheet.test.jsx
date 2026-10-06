import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PaySheet from '../PaySheet.jsx';

const bills = [
  { expenseId: 'b1', restaurantId: 'r1', amount: 500, due: 500, occurredAt: '2026-09-01T06:00:00Z', pending: false },
  { expenseId: 'b2', restaurantId: 'r1', amount: 300, due: 300, occurredAt: '2026-09-02T06:00:00Z', pending: true },
];

describe('PaySheet', () => {
  it('previews oldest-first, lets you untick a bill, and submits explicit allocations', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async (body) => ({
      bills,
      allocations: body.allocations || [{ expenseId: 'b1', restaurantId: 'r1', amount: 500 }, { expenseId: 'b2', restaurantId: 'r1', amount: 100 }],
      unallocated: body.allocations ? 600 - body.allocations.reduce((s, a) => s + a.amount, 0) : 0,
    }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    const onPaid = vi.fn();
    render(<PaySheet open title="Pay Vasundhra" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={onPaid} />);

    await user.type(screen.getByLabelText('Amount'), '600');
    await waitFor(() => expect(screen.getByLabelText(/Bill of 1 Sept/)).toBeChecked());
    expect(screen.getByText(/awaiting approval/i)).toBeInTheDocument();

    await user.click(screen.getByLabelText(/Bill of 2 Sept/));
    await waitFor(() => expect(screen.getByText(/Rs\. 100 stays as advance|₹100 stays as advance/)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /^Pay ₹600$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    const body = submit.mock.calls[0][0];
    expect(body.supplierId).toBe('s1');
    expect(body.allocations).toEqual([{ expenseId: 'b1', amount: 500 }]);
    expect(body.mode).toBe('cash');
    expect(onPaid).toHaveBeenCalled();
  });

  it('shows the server error and keeps the sheet open', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 50 }));
    const submit = vi.fn(async () => { const e = new Error('x'); e.response = { data: { error: "That day's drawer is closed" } }; throw e; });
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={() => {}} />);
    await user.type(screen.getByLabelText('Amount'), '50');
    await user.click(screen.getByRole('button', { name: /^Pay ₹50$/ }));
    expect(await screen.findByText(/drawer is closed/)).toBeInTheDocument();
  });
});
