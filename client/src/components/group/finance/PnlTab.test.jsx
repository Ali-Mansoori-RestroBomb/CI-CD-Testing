import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupPnl: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupPnl } from '../../../api/group.js';
import PnlTab from './PnlTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: {
    revenue: 120000,
    cogs: 40000,
    grossProfit: 80000,
    labour: 20000,
    operating: 15000,
    netProfit: 45000,
    grossMarginPct: 66.7,
    netMarginPct: 37.5,
    foodCostPct: 33.3,
  },
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      revenue: 120000,
      cogs: 40000,
      grossProfit: 80000,
      netProfit: 45000,
      netMarginPct: 37.5,
      foodCostPct: 33.3,
    },
  ],
};

describe('PnlTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupPnl.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders a margin percentage and the branch name', async () => {
    render(
      <MemoryRouter>
        <PnlTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect((await screen.findAllByText('Bandra')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/37\.5%/).length).toBeGreaterThan(0);
  });

  it('exports CSV via window.open with the pnl export URL', async () => {
    render(
      <MemoryRouter>
        <PnlTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    await screen.findAllByText('Bandra');
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('/group/reports/export/pnl'),
      '_blank'
    );
  });
});
