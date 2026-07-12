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
});
