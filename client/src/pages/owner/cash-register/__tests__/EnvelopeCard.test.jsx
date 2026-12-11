import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import EnvelopeCard from '../EnvelopeCard.jsx';
import {
  getEnvelope, startEnvelope, createEnvelopeDeposit, voidEnvelopeDeposit,
} from '../../../../api/cashEnvelope.js';
import { uploadReceipt } from '../../../../api/expenses.js';

vi.mock('../../../../api/cashEnvelope.js', () => ({
  getEnvelope: vi.fn(),
  startEnvelope: vi.fn(),
  createEnvelopeDeposit: vi.fn(),
  voidEnvelopeDeposit: vi.fn(),
}));
vi.mock('../../../../api/expenses.js', () => ({ uploadReceipt: vi.fn() }));

const notStarted = {
  enabled: true, started: false, startedAt: null, openingBalance: 0, balance: 0, additions: [], deposits: [],
};
const started = {
  enabled: true, started: true, startedAt: '2026-10-01T00:00:00.000Z', openingBalance: 500, balance: 1210,
  additions: [{ shiftId: 's1', closedAt: '2026-10-04T18:00:00.000Z', amount: 710 }],
  deposits: [{
    id: 'd1', amount: 500, depositedAt: '2026-10-02T10:00:00.000Z', note: 'to HDFC', receiptUrl: '',
    recordedBy: 'Owner', voided: false,
  }],
};

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

describe('EnvelopeCard — not started', () => {
  it('owner sees the start prompt and Start calls startEnvelope with the entered amount', async () => {
    getEnvelope.mockResolvedValue({ data: notStarted });
    startEnvelope.mockResolvedValue({ data: { startedAt: new Date().toISOString(), openingBalance: 300 } });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    await screen.findByText(/how much cash is in it right now/i);

    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: /^start$/i }));

    await waitFor(() => expect(startEnvelope).toHaveBeenCalledWith('r1', { openingBalance: 300 }));
  });

  it('non-owner sees the ask-the-owner line and no Start control', async () => {
    getEnvelope.mockResolvedValue({ data: notStarted });

    render(<EnvelopeCard rid="r1" canStart={false} canVoid={false} />);
    await screen.findByText(/ask the owner to start the envelope/i);

    expect(screen.queryByRole('button', { name: /^start$/i })).toBeNull();
    expect(startEnvelope).not.toHaveBeenCalled();
  });
});

describe('EnvelopeCard — started', () => {
  it('shows the balance and the latest addition', async () => {
    getEnvelope.mockResolvedValue({ data: started });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    await screen.findByText(/1,210/);

    expect(screen.getByText(/\+₹710 from close on 4 Oct/)).toBeTruthy();
  });

  it('deposit sheet prefills the balance and sends amount/note/receiptUrl; a 400 shows inline', async () => {
    getEnvelope.mockResolvedValue({ data: started });
    createEnvelopeDeposit.mockRejectedValue({ response: { data: { error: 'The envelope only has ₹1,210' } } });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    fireEvent.click(await screen.findByRole('button', { name: /deposit to bank/i }));

    const amountInput = screen.getByLabelText(/amount/i);
    expect(amountInput.value).toBe('1210');

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(createEnvelopeDeposit).toHaveBeenCalled());
    const [ridArg, body] = createEnvelopeDeposit.mock.calls[0];
    expect(ridArg).toBe('r1');
    expect(body.amount).toBe(1210);
    expect(body).toHaveProperty('note');
    expect(body).toHaveProperty('receiptUrl');

    await screen.findByText(/only has ₹1,210/);
  });

  it('disables Save while the receipt uploads, and still allows saving if the upload fails', async () => {
    getEnvelope.mockResolvedValue({ data: started });
    let resolveUpload;
    uploadReceipt.mockReturnValue(new Promise((res) => { resolveUpload = res; }));
    createEnvelopeDeposit.mockResolvedValue({ data: {} });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    fireEvent.click(await screen.findByRole('button', { name: /deposit to bank/i }));

    const file = new File(['x'], 'receipt.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/receipt/i), { target: { files: [file] } });

    await waitFor(() => expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled());

    // upload fails — Save must re-enable so the deposit can still be saved without a receipt
    resolveUpload(Promise.reject(new Error('boom')));
    await waitFor(() => expect(screen.getByRole('button', { name: /^save$/i })).not.toBeDisabled());

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(createEnvelopeDeposit).toHaveBeenCalled());
    expect(createEnvelopeDeposit.mock.calls[0][1].receiptUrl).toBe('');
  });

  it('voids a live deposit after confirm, calling voidEnvelopeDeposit', async () => {
    getEnvelope.mockResolvedValue({ data: started });
    voidEnvelopeDeposit.mockResolvedValue({ data: {} });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    fireEvent.click(await screen.findByRole('button', { name: /void/i }));

    await waitFor(() => expect(voidEnvelopeDeposit).toHaveBeenCalledWith('r1', 'd1', expect.any(String)));
  });

  it('shows a voided deposit struck through, with no Void button', async () => {
    getEnvelope.mockResolvedValue({
      data: { ...started, deposits: [{ ...started.deposits[0], voided: true }] },
    });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    await screen.findByText(/voided/i);
    expect(screen.queryByRole('button', { name: /^void$/i })).toBeNull();
  });

  it('hides Void for a non-owner/manager even on a live deposit', async () => {
    getEnvelope.mockResolvedValue({ data: started });

    render(<EnvelopeCard rid="r1" canStart={false} canVoid={false} />);
    await screen.findByText(/1,210/);
    expect(screen.queryByRole('button', { name: /^void$/i })).toBeNull();
  });
});

describe('EnvelopeCard — load failure (final review #1)', () => {
  it('a failed GET shows the error and Retry, never the Start form', async () => {
    getEnvelope.mockRejectedValueOnce({ response: { data: { error: 'Server down' } } });
    getEnvelope.mockResolvedValueOnce({ data: started });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    await screen.findByText(/server down/i);
    expect(screen.queryByText(/how much cash is in it right now/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /^start$/i })).toBeNull();
    expect(screen.queryByText(/ask the owner to start/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await screen.findByText(/1,210/);
    expect(getEnvelope).toHaveBeenCalledTimes(2);
    expect(startEnvelope).not.toHaveBeenCalled();
  });
});

describe('EnvelopeCard — back-dated deposit (final review #6)', () => {
  it('sends a changed date as business noon IST, not a bare YYYY-MM-DD', async () => {
    getEnvelope.mockResolvedValue({ data: started });
    createEnvelopeDeposit.mockResolvedValue({ data: {} });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    fireEvent.click(await screen.findByRole('button', { name: /deposit to bank/i }));
    fireEvent.change(screen.getByLabelText(/^date$/i), { target: { value: '2026-10-03' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(createEnvelopeDeposit).toHaveBeenCalled());
    expect(createEnvelopeDeposit.mock.calls[0][1].depositedAt).toBe('2026-10-03T12:00:00+05:30');
  });
});

describe('EnvelopeCard — change starting amount (final review #11)', () => {
  const noLiveDeposits = { ...started, deposits: [{ ...started.deposits[0], voided: true }] };

  it('owner with no live deposits can change the starting amount, keeping startedAt', async () => {
    getEnvelope.mockResolvedValue({ data: noLiveDeposits });
    startEnvelope.mockResolvedValue({ data: {} });

    render(<EnvelopeCard rid="r1" canStart canVoid />);
    fireEvent.click(await screen.findByRole('button', { name: /change starting amount/i }));
    fireEvent.change(screen.getByLabelText(/starting amount/i), { target: { value: '750' } });
    fireEvent.click(screen.getByRole('button', { name: /save starting amount/i }));

    await waitFor(() => expect(startEnvelope).toHaveBeenCalledWith('r1', {
      openingBalance: 750, startedAt: noLiveDeposits.startedAt,
    }));
  });

  it('is hidden while a live deposit exists', async () => {
    getEnvelope.mockResolvedValue({ data: started });
    render(<EnvelopeCard rid="r1" canStart canVoid />);
    await screen.findByText(/1,210/);
    expect(screen.queryByRole('button', { name: /change starting amount/i })).toBeNull();
  });

  it('is hidden for a non-owner', async () => {
    getEnvelope.mockResolvedValue({ data: noLiveDeposits });
    render(<EnvelopeCard rid="r1" canStart={false} canVoid />);
    await screen.findByText(/1,210/);
    expect(screen.queryByRole('button', { name: /change starting amount/i })).toBeNull();
  });
});
