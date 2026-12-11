import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupApprovals: vi.fn(),
  actGroupApproval: vi.fn(),
}));

import { getGroupApprovals, actGroupApproval } from '../../../api/group.js';
import ApprovalsTab from './ApprovalsTab.jsx';

const payload = {
  totalPending: 2,
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      pending: [
        {
          id: 'e1',
          amount: 250,
          type: 'purchase',
          subCategory: 'Dairy',
          categoryName: 'Milk',
          paidTo: 'Local Dairy',
          occurredAt: '2026-07-10T10:00:00.000Z',
          loggedByName: 'Ravi',
        },
      ],
    },
    {
      restaurantId: 'r2',
      name: 'Powai',
      access: 'view',
      live: true,
      pending: [
        {
          id: 'e2',
          amount: 500,
          type: 'purchase',
          subCategory: 'Utilities',
          categoryName: 'Electricity',
          paidTo: 'BEST',
          occurredAt: '2026-07-10T10:00:00.000Z',
          loggedByName: 'Meera',
        },
      ],
    },
  ],
};

describe('ApprovalsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupApprovals.mockResolvedValue(payload);
    actGroupApproval.mockResolvedValue({ ok: true, id: 'e1', status: 'approved' });
  });

  it('renders pending expenses, approves for full-access branches, and hides actions for view-only branches', async () => {
    render(
      <MemoryRouter>
        <ApprovalsTab range={{ from: '2026-07-10', to: '2026-07-10' }} />
      </MemoryRouter>
    );

    expect(await screen.findByText('Bandra')).toBeInTheDocument();
    expect(screen.getAllByText(/250/).length).toBeGreaterThan(0);
    expect(screen.getByText('Milk')).toBeInTheDocument();

    const bandraPanel = screen.getByText('Bandra').closest('div[class*="rounded-2xl"]') || screen.getByText('Bandra').closest('div');
    const approveBtn = within(bandraPanel.parentElement || bandraPanel).getByRole('button', { name: /approve/i });
    approveBtn.click();

    await waitFor(() => expect(actGroupApproval).toHaveBeenCalledWith('r1', 'e1', 'approve'));
    await waitFor(() => expect(screen.queryByText('Milk')).not.toBeInTheDocument());

    const powaiPanel = screen.getByText('Powai').closest('div');
    expect(screen.getByText(/view only/i)).toBeInTheDocument();
    expect(within(powaiPanel.parentElement || powaiPanel).queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });
});
