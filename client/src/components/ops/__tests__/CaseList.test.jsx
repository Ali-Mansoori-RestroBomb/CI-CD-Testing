import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/opsIncentives.js', () => ({
  listOpsCases: vi.fn(),
  decideOpsCase: vi.fn(),
  reverseOpsCase: vi.fn(),
}));

import { listOpsCases, decideOpsCase, reverseOpsCase } from '../../../api/opsIncentives.js';
import CaseList from '../CaseList.jsx';

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const pending = (over = {}) => ({
  _id: 'c1', restaurantId: 'r1', ruleName: 'Missed 3', effect: 'penalty', staffName: 'Ramesh', staffRole: 'cashier',
  proposedAmount: 50, amount: null, status: 'pending', cooOnly: false, createdAt: daysAgo(1),
  evidence: [{ ymd: '2026-10-20', label: 'Unlock', outcome: 'missed' }, { ymd: '2026-10-21', label: 'Unlock', outcome: 'missed' }],
  decision: {}, ...over,
});
const scope = { restaurantId: 'r1' };

beforeEach(() => {
  vi.clearAllMocks();
  listOpsCases.mockResolvedValue({ cases: [pending()], pendingCount: 1 });
  decideOpsCase.mockResolvedValue({ case: {} });
  reverseOpsCase.mockResolvedValue({ case: {} });
});

describe('CaseList', () => {
  it('shows evidence dates with Apply and Waive on a pending case', async () => {
    render(<CaseList scope={scope} />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/20 Oct/)).toBeInTheDocument();
    expect(screen.getByText(/21 Oct/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^apply/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^waive/i })).toBeInTheDocument();
  });

  it('Waive requires a reason', async () => {
    const user = userEvent.setup();
    render(<CaseList scope={scope} />);
    await user.click(await screen.findByRole('button', { name: /^waive/i }));
    await user.click(screen.getByRole('button', { name: /confirm waive/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/reason/i);
    expect(decideOpsCase).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/reason/i), 'Was on leave');
    await user.click(screen.getByRole('button', { name: /confirm waive/i }));
    await waitFor(() => expect(decideOpsCase).toHaveBeenCalledWith(scope, 'c1', { action: 'waive', reason: 'Was on leave' }));
  });

  it('Apply can lower the amount, never raise it', async () => {
    const user = userEvent.setup();
    render(<CaseList scope={scope} />);
    await user.click(await screen.findByRole('button', { name: /^apply/i }));
    const amt = screen.getByLabelText(/amount/i);
    expect(amt).toHaveValue(50);
    await user.clear(amt);
    await user.type(amt, '80');
    await user.click(screen.getByRole('button', { name: /confirm apply/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/more than the proposed/i);
    expect(decideOpsCase).not.toHaveBeenCalled();
    await user.clear(amt);
    await user.type(amt, '30');
    await user.click(screen.getByRole('button', { name: /confirm apply/i }));
    await waitFor(() => expect(decideOpsCase).toHaveBeenCalledWith(scope, 'c1', { action: 'apply', amount: 30, reason: '' }));
  });

  it('a decided case shows who and how much, with no buttons', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ status: 'applied', amount: 30, decision: { by: { name: 'Asha' } } })], pendingCount: 0 });
    render(<CaseList scope={scope} initialStatus="applied" />);
    expect(await screen.findByText('Applied by Asha · ₹30')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^apply/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^waive/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reverse/i })).toBeNull();
  });

  it('a waived case shows who waived it', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ status: 'waived', decision: { by: { name: 'Asha' }, reason: 'Leave' } })], pendingCount: 0 });
    render(<CaseList scope={scope} initialStatus="waived" />);
    expect(await screen.findByText(/Waived by Asha/)).toBeInTheDocument();
  });

  it('a 409 on decide says so, names who if known, and refreshes', async () => {
    decideOpsCase.mockRejectedValue({ response: { status: 409, data: { error: 'x' } } });
    const user = userEvent.setup();
    render(<CaseList scope={scope} />);
    await user.click(await screen.findByRole('button', { name: /^apply/i }));
    await user.click(screen.getByRole('button', { name: /confirm apply/i }));
    expect(await screen.findByText('Already decided by someone else')).toBeInTheDocument();
    await waitFor(() => expect(listOpsCases.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('names the decider on a 409 when the payload has them', async () => {
    decideOpsCase.mockRejectedValue({ response: { status: 409, data: { error: 'x', decidedBy: { name: 'Priya' } } } });
    const user = userEvent.setup();
    render(<CaseList scope={scope} />);
    await user.click(await screen.findByRole('button', { name: /^apply/i }));
    await user.click(screen.getByRole('button', { name: /confirm apply/i }));
    expect(await screen.findByText('Already decided by Priya')).toBeInTheDocument();
  });

  it('a 403 on a manager case says only the COO or owner can decide', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ cooOnly: true })], pendingCount: 1 });
    decideOpsCase.mockRejectedValue({ response: { status: 403, data: { error: 'nope' } } });
    const user = userEvent.setup();
    render(<CaseList scope={scope} />);
    expect(await screen.findByText(/manager — coo decides/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^apply/i }));
    await user.click(screen.getByRole('button', { name: /confirm apply/i }));
    expect(await screen.findByText('Only the COO or owner can decide this one.')).toBeInTheDocument();
  });

  it('marks a pending case older than 7 days in amber', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ createdAt: daysAgo(8) })], pendingCount: 1 });
    render(<CaseList scope={scope} />);
    const tag = await screen.findByText('Waiting 8 days');
    expect(tag.className).toMatch(/warning|amber/);
  });

  it('does not mark a recent pending case', async () => {
    render(<CaseList scope={scope} />);
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/waiting/i)).toBeNull();
  });

  it('Reverse needs a reason and shows the paid-run message on 409', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ status: 'applied', amount: 50, decision: { by: { name: 'Asha' } } })], pendingCount: 0 });
    reverseOpsCase.mockRejectedValue({ response: { status: 409, data: { error: 'This has already been settled and can no longer be reversed.' } } });
    const user = userEvent.setup();
    render(<CaseList scope={scope} initialStatus="applied" canReverse />);
    await user.click(await screen.findByRole('button', { name: /^reverse/i }));
    await user.click(screen.getByRole('button', { name: /confirm reverse/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/reason/i);
    await user.type(screen.getByLabelText(/reason/i), 'Mistake');
    await user.click(screen.getByRole('button', { name: /confirm reverse/i }));
    expect(await screen.findByText("Already paid in a salary run — can't reverse.")).toBeInTheDocument();
    expect(reverseOpsCase).toHaveBeenCalledWith(scope, 'c1', { reason: 'Mistake' });
  });

  it('hides Reverse without permission', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ status: 'applied', amount: 50, decision: { by: { name: 'Asha' } } })], pendingCount: 0 });
    render(<CaseList scope={scope} initialStatus="applied" canReverse={false} />);
    await screen.findByText(/Applied by Asha/);
    expect(screen.queryByRole('button', { name: /reverse/i })).toBeNull();
  });

  it('reports the pending count to the parent', async () => {
    const onCount = vi.fn();
    listOpsCases.mockResolvedValue({ cases: [pending()], pendingCount: 4 });
    render(<CaseList scope={scope} onCount={onCount} />);
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(4));
  });

  it('canDecide=false hides Apply and Waive and says view only', async () => {
    render(<CaseList scope={scope} canDecide={false} />);
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /^apply/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^waive/i })).toBeNull();
    expect(screen.getByText(/view only/i)).toBeInTheDocument();
  });

  it('a reverse 409 that is not about payroll shows the server message', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ status: 'applied', amount: 50, decision: { by: { name: 'Asha' } } })], pendingCount: 0 });
    reverseOpsCase.mockRejectedValue({ response: { status: 409, data: { error: 'This case was already reversed.' } } });
    const user = userEvent.setup();
    render(<CaseList scope={scope} initialStatus="applied" canReverse />);
    await user.click(await screen.findByRole('button', { name: /^reverse/i }));
    await user.type(screen.getByLabelText(/reason/i), 'Mistake');
    await user.click(screen.getByRole('button', { name: /confirm reverse/i }));
    expect(await screen.findByText('This case was already reversed.')).toBeInTheDocument();
    expect(screen.queryByText(/salary run/i)).toBeNull();
  });

  it('shows evidence outcomes with every underscore replaced', async () => {
    listOpsCases.mockResolvedValue({ cases: [pending({ evidence: [{ ymd: '2026-10-20', label: 'X', outcome: 'sent_back_late' }] })], pendingCount: 1 });
    render(<CaseList scope={scope} />);
    expect(await screen.findByText(/sent back late/)).toBeInTheDocument();
  });
});
