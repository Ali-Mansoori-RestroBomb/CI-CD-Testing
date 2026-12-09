import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/group.js', () => ({
  getGroupTargets: vi.fn(),
  putGroupTarget: vi.fn(),
  decideGroupTarget: vi.fn(),
  deleteGroupTarget: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { getGroupTargets, putGroupTarget, deleteGroupTarget, getGroupMe } from '../../../../api/group.js';
import TargetsTab from '../TargetsTab.jsx';

const ME = {
  tier: 'owner',
  member: null,
  branches: [
    { restaurantId: 'r1', name: 'Andheri', access: 'full', isActive: true },
    { restaurantId: 'r2', name: 'Bandra', access: 'full', isActive: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  getGroupMe.mockResolvedValue(ME);
  getGroupTargets.mockResolvedValue({
    targets: [{ id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null }],
    metrics: [],
  });
});

describe('TargetsTab per-branch overrides', () => {
  it('hides the branch list until it is asked for', async () => {
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    expect(screen.queryByText('Andheri')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByText('Andheri')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });

  it('shows a branch with no override as inheriting the chain figure', async () => {
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findAllByText(/inherits 30%/i)).toHaveLength(2);
  });

  it('saves an override against the branch, not the chain', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    const input = await screen.findByLabelText(/food cost target for bandra/i);
    await userEvent.type(input, '35');
    await userEvent.click(screen.getByRole('button', { name: /save bandra/i }));
    await waitFor(() => expect(putGroupTarget).toHaveBeenCalledWith({
      metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35,
    }));
  });

  it('an existing override reads as an override, and can be dropped back to the default', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35, pending: null },
      ],
      metrics: [],
    });
    deleteGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByText(/overridden to 35%/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /use the chain target for bandra/i }));
    await waitFor(() => expect(deleteGroupTarget).toHaveBeenCalledWith('b1'));
  });

  it('an executive can propose an override but never remove one', async () => {
    getGroupMe.mockResolvedValue({ ...ME, tier: 'member', member: { title: 'CFO', permissions: ['finance'], branches: [] } });
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35, pending: null },
      ],
      metrics: [],
    });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByRole('button', { name: /save bandra/i })).toBeInTheDocument();
    // Clearing is owner-only on the server; a control that 403s reads as broken.
    expect(screen.queryByRole('button', { name: /use the chain target for bandra/i })).toBeNull();
  });

  // F3: `branches.length > 1` alone gated the disclosure — stranding a
  // single-branch chain's own override with no way to see or clear it.
  it('a one-branch chain can still see and clear its own branch override', async () => {
    getGroupMe.mockResolvedValue({ tier: 'owner', member: null, branches: [{ restaurantId: 'r1', name: 'Andheri', access: 'full', isActive: true }] });
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r1', value: 35, pending: null },
      ],
      metrics: [],
    });
    deleteGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    // The disclosure button must exist at all — this is what was missing.
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByText(/overridden to 35%/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /use the chain target for andheri/i }));
    await waitFor(() => expect(deleteGroupTarget).toHaveBeenCalledWith('b1'));
  });

  // F3: a branch-scope row whose branch left the group is otherwise never
  // listed, never clearable, and silently reapplies if that branch rejoins.
  it('the owner can see and clear a target left behind by a branch no longer in the chain', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r-gone', value: 40, pending: null },
      ],
      metrics: [],
    });
    deleteGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    const orphanRow = (await screen.findByText(/no longer in this chain/i)).closest('li');
    expect(within(orphanRow).getByText(/was overridden to 40%/i)).toBeInTheDocument();
    // The chain-level target (value 30) has its own "Clear" button too — scope
    // to the orphaned row's own list item so this clicks the right one.
    await userEvent.click(within(orphanRow).getByRole('button', { name: /^clear$/i }));
    await waitFor(() => expect(deleteGroupTarget).toHaveBeenCalledWith('b1'));
  });

  it('an executive sees the orphaned branch row but gets no clear control for it', async () => {
    getGroupMe.mockResolvedValue({ ...ME, tier: 'member', member: { title: 'CFO', permissions: ['finance'], branches: [] } });
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r-gone', value: 40, pending: null },
      ],
      metrics: [],
    });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    const orphanRow = (await screen.findByText(/no longer in this chain/i)).closest('li');
    // Clearing is owner-only on the server; an executive must never see a
    // control that will just 403.
    expect(within(orphanRow).queryByRole('button')).toBeNull();
  });
});
