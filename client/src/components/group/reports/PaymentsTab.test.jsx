import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupPaymentsReport: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupPaymentsReport } from '../../../api/group.js';
import PaymentsTab from './PaymentsTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: {
    byMethod: {
      cash: { orders: 10, revenue: 5000 },
      upi: { orders: 20, revenue: 12000 },
      card: { orders: 3, revenue: 2000 },
      online: { orders: 5, revenue: 3000 },
      unpaid: { orders: 1, revenue: 0 },
    },
    bySource: { direct: { orders: 30, revenue: 18000 }, swiggy: { orders: 5, revenue: 3000 }, zomato: { orders: 4, revenue: 1000 }, other: { orders: 0, revenue: 0 } },
    aggregatorSharePct: 18.5,
    unsettledCount: 2,
    unsettledAmount: 1500,
    total: 22000,
  },
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      byMethod: { cash: { orders: 10, revenue: 5000 }, upi: { orders: 20, revenue: 12000 }, card: { orders: 3, revenue: 2000 }, online: { orders: 5, revenue: 3000 }, unpaid: { orders: 1, revenue: 0 } },
      bySource: { direct: { orders: 30, revenue: 18000 }, swiggy: { orders: 5, revenue: 3000 }, zomato: { orders: 4, revenue: 1000 }, other: { orders: 0, revenue: 0 } },
      aggregatorSharePct: 18.5,
      unsettledCount: 2,
      unsettledAmount: 1500,
      total: 22000,
    },
  ],
};

describe('PaymentsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupPaymentsReport.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders combined method split and a branch name', async () => {
    render(
      <MemoryRouter>
        <PaymentsTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect(await screen.findByText('Bandra')).toBeInTheDocument();
    expect(screen.getAllByText(/UPI/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/12,000/).length).toBeGreaterThan(0);
  });

  it('exports CSV via window.open with the payments export URL', async () => {
    render(
      <MemoryRouter>
        <PaymentsTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    await screen.findByText('Bandra');
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('/group/reports/export/payments'),
      '_blank'
    );
    expect(window.open).toHaveBeenCalledWith(expect.stringContaining('format=csv'), '_blank');
  });
});
