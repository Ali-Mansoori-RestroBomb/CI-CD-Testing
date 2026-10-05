import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/group.js', () => ({
  getGroupTargets: vi.fn(),
  putGroupTarget: vi.fn(),
  decideGroupTarget: vi.fn(),
  deleteGroupTarget: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { getGroupTargets, putGroupTarget, decideGroupTarget, deleteGroupTarget, getGroupMe } from '../../../../api/group.js';
import TargetsTab from '../TargetsTab.jsx';

const OWNER = { tier: 'owner', member: null, branches: [{ restaurantId: 'r1', name: 'Andheri' }] };
const CFO = { tier: 'member', member: { title: 'CFO', permissions: ['finance'], branches: [] }, branches: [{ restaurantId: 'r1', name: 'Andheri' }] };

beforeEach(() => {
  vi.clearAllMocks();
  getGroupTargets.mockResolvedValue({ targets: [], metrics: [] });
  getGroupMe.mockResolvedValue(OWNER);
});

describe('TargetsTab', () => {
  it('lists every targetable metric even before any target exists', async () => {
    render(<TargetsTab />);
    expect(await screen.findByText('Food cost')).toBeInTheDocument();
    expect(screen.getByText('Revenue')).toBeInTheDocument();
    expect(screen.getByText('Net margin')).toBeInTheDocument();
  });

  it('shows a money target as a per-day figure and a ratio as a percentage', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 't1', metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000, pending: null },
        { id: 't2', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
      ],
      metrics: [],
    });
    render(<TargetsTab />);
    expect(await screen.findByText(/25,000\s*\/\s*day/i)).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
  });

  it('an executive sees their pending proposal and no approve control', async () => {
    getGroupMe.mockResolvedValue(CFO);
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30,
        pending: { value: 27, proposedByName: 'Priya', note: '' } }],
      metrics: [],
    });
    render(<TargetsTab />);
    expect(await screen.findByText(/waiting for the owner/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
  });

  it('the owner sees approve and reject on a pending proposal', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30,
        pending: { value: 27, proposedByName: 'Priya', note: '' } }],
      metrics: [],
    });
    decideGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    const approve = await screen.findByRole('button', { name: /approve/i });
    await userEvent.click(approve);
    await waitFor(() => expect(decideGroupTarget).toHaveBeenCalledWith('t1', 'approve', ''));
  });

  it('the owner can clear an active target', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null }],
      metrics: [],
    });
    deleteGroupTarget.mockResolvedValue({ ok: true, id: 't1' });
    render(<TargetsTab />);
    const clearButton = await screen.findByRole('button', { name: /clear/i });
    await userEvent.click(clearButton);
    await waitFor(() => expect(deleteGroupTarget).toHaveBeenCalledWith('t1'));
  });

  it('an executive never sees a Clear control', async () => {
    getGroupMe.mockResolvedValue(CFO);
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null }],
      metrics: [],
    });
    render(<TargetsTab />);
    expect(await screen.findByText('Food cost')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /clear/i })).toBeNull();
  });

  it('saving a money target sends the per-day value, not the monthly one', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    // `$` anchors past the sibling "Revenue target period" select.
    const input = await screen.findByLabelText(/revenue target$/i);
    await userEvent.clear(input);
    await userEvent.type(input, '25000');
    await userEvent.click(screen.getByRole('button', { name: /save revenue/i }));
    await waitFor(() =>
      expect(putGroupTarget).toHaveBeenCalledWith(expect.objectContaining({ metric: 'revenue', scope: 'chain', value: 25000 })));
  });

  it('a monthly figure is divided to per-day before it is sent, and shown first', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    await screen.findByLabelText(/revenue target$/i);
    await userEvent.selectOptions(screen.getByLabelText(/revenue target period/i), 'month');
    await userEvent.type(screen.getByLabelText(/revenue target$/i), '750000');
    // The CFO sees what will be stored before storing it.
    expect(await screen.findByText(/25,000\s*\/\s*day/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save revenue/i }));
    await waitFor(() =>
      expect(putGroupTarget).toHaveBeenCalledWith(expect.objectContaining({ metric: 'revenue', value: 25000 })));
  });

  it('surfaces a server refusal instead of failing silently', async () => {
    putGroupTarget.mockRejectedValue({ response: { data: { error: 'Food cost is a percentage — it cannot exceed 100.' } } });
    render(<TargetsTab />);
    const input = await screen.findByLabelText(/food cost target/i);
    await userEvent.clear(input);
    await userEvent.type(input, '150');
    await userEvent.click(screen.getByRole('button', { name: /save food cost/i }));
    expect(await screen.findByText(/cannot exceed 100/i)).toBeInTheDocument();
  });

  it('an executive with missing profile (tier: member, member: null) gets no owner-only controls', async () => {
    getGroupMe.mockResolvedValue({ tier: 'member', member: null, branches: [{ restaurantId: 'r1', name: 'Andheri' }] });
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30,
        pending: { value: 27, proposedByName: 'Priya', note: '' } }],
      metrics: [],
    });
    render(<TargetsTab />);
    // The approve/reject buttons are owner-only. This executive should not see them.
    expect(await screen.findByText(/waiting for the owner/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reject/i })).toBeNull();
  });
});
