import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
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

  it('uploads a receipt photo on pick and sends its URL on pay', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 0 }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    const uploadReceipt = vi.fn(async (file) => `https://cdn.example/${file.name}`);
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} uploadReceipt={uploadReceipt} allowReserve onClose={() => {}} onPaid={() => {}} />);

    const file = new File(['x'], 'bill.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Receipt photo'), file);
    await waitFor(() => expect(uploadReceipt).toHaveBeenCalledWith(file));
    await waitFor(() => expect(screen.getByText('bill.jpg')).toBeInTheDocument());

    await user.type(screen.getByLabelText('Amount'), '100');
    await user.click(screen.getByRole('button', { name: /^Pay ₹100$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].receiptUrl).toBe('https://cdn.example/bill.jpg');
  });

  it('disables Pay while the receipt photo is uploading, and re-enables once it settles', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 0 }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    let resolveUpload;
    const uploadReceipt = vi.fn(() => new Promise((res) => { resolveUpload = res; }));
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} uploadReceipt={uploadReceipt} allowReserve onClose={() => {}} onPaid={() => {}} />);

    await user.type(screen.getByLabelText('Amount'), '100');
    const file = new File(['x'], 'bill.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Receipt photo'), file);

    await waitFor(() => expect(screen.getByText('Uploading…')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Pay ₹100$/ })).toBeDisabled();

    resolveUpload('https://cdn.example/r.jpg');
    await waitFor(() => expect(screen.queryByText('Uploading…')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Pay ₹100$/ })).not.toBeDisabled();
  });

  it('shows an upload error but still lets you pay without the receipt', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 0 }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    const uploadReceipt = vi.fn(async () => { const e = new Error('x'); e.response = { data: { error: 'Receipt storage is not configured' } }; throw e; });
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} uploadReceipt={uploadReceipt} allowReserve onClose={() => {}} onPaid={() => {}} />);

    await user.type(screen.getByLabelText('Amount'), '100');
    const file = new File(['x'], 'bill.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Receipt photo'), file);
    expect(await screen.findByText(/Receipt storage is not configured/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Pay ₹100$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].receiptUrl).toBeUndefined();
  });

  it('renders no receipt control when uploadReceipt is not supplied', () => {
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 0 }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={() => {}} />);
    expect(screen.queryByLabelText(/Receipt photo/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Receipt photo')).not.toBeInTheDocument();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('unticking a bill does not start an endless preview loop', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // A fresh response object (and fresh bills array) every call, like the real API.
    const preview = vi.fn(async (body) => ({
      bills: bills.map((b) => ({ ...b })),
      allocations: body.allocations || [{ expenseId: 'b1', restaurantId: 'r1', amount: 500 }, { expenseId: 'b2', restaurantId: 'r1', amount: 100 }],
      unallocated: body.allocations ? 600 - body.allocations.reduce((s, a) => s + a.amount, 0) : 0,
    }));
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={vi.fn()} allowReserve onClose={() => {}} onPaid={() => {}} />);
    await user.type(screen.getByLabelText('Amount'), '600');
    await waitFor(() => expect(screen.getByLabelText(/Bill of 2 Sept/)).toBeChecked());
    await user.click(screen.getByLabelText(/Bill of 2 Sept/));
    const before = preview.mock.calls.length;
    // Step in small slices so React flushes effects between them (2s in total).
    for (let i = 0; i < 20; i++) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(preview.mock.calls.length - before).toBeLessThanOrEqual(2);
  });

  it('unticking every bill sends allocations: [] and shows it all as advance', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async (body) => ({
      bills,
      allocations: body.allocations || [{ expenseId: 'b1', restaurantId: 'r1', amount: 500 }, { expenseId: 'b2', restaurantId: 'r1', amount: 100 }],
      unallocated: body.allocations ? 600 - body.allocations.reduce((s, a) => s + a.amount, 0) : 0,
    }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={() => {}} />);
    await user.type(screen.getByLabelText('Amount'), '600');
    await waitFor(() => expect(screen.getByLabelText(/Bill of 1 Sept/)).toBeChecked());
    await user.click(screen.getByLabelText(/Bill of 1 Sept/));
    await user.click(screen.getByLabelText(/Bill of 2 Sept/));
    await waitFor(() => expect(screen.getByText(/₹600 stays as advance/)).toBeInTheDocument());
    expect(preview.mock.calls.at(-1)[0].allocations).toEqual([]);
    await user.click(screen.getByRole('button', { name: /^Pay ₹600$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].allocations).toEqual([]);
  });
});
