import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupCash: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupCash } from '../../../api/group.js';
import CashTab from './CashTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: { cashSales: 50000, cashOutExpense: 8000, cashOutWithdrawal: 5000, cashInDeposit: 2000, netCash: 39000 },
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      cashSales: 50000,
      cashOutExpense: 8000,
      cashOutWithdrawal: 5000,
      cashInDeposit: 2000,
      netCash: 39000,
    },
  ],
};

describe('CashTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupCash.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders the net cash figure and branch name', async () => {
    render(
      <MemoryRouter>
        <CashTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect((await screen.findAllByText('Bandra')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/39,000/).length).toBeGreaterThan(0);
  });

  it('does not render an Envelope column when no branch reports a balance', async () => {
    render(
      <MemoryRouter>
        <CashTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    await screen.findAllByText('Bandra');
    expect(screen.queryByText('Envelope (now)')).not.toBeInTheDocument();
  });

  it('renders an Envelope column only when at least one branch reports a balance, with "—" for branches that do not', async () => {
    getGroupCash.mockResolvedValue({
      ...payload,
      combined: { ...payload.combined, envelopeBalance: 1200 },
      branches: [
        { ...payload.branches[0], envelopeBalance: 1200 },
        { restaurantId: 'r2', name: 'Andheri', access: 'full', live: true, cashSales: 1000, cashOutExpense: 0, cashOutWithdrawal: 0, cashInDeposit: 0, netCash: 1000, envelopeBalance: null },
      ],
    });
    render(
      <MemoryRouter>
        <CashTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect((await screen.findAllByText('Envelope (now)')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,200/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});
