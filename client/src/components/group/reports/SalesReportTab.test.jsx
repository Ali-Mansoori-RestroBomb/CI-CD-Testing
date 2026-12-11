import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupSalesReport: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupSalesReport } from '../../../api/group.js';
import SalesReportTab from './SalesReportTab.jsx';

const summaryPayload = {
  type: 'summary',
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: { orders: 2, netSales: 500, itemSales: 520, discounts: 20, cancelled: 0, cancelledAmount: 0, aov: 250 },
  branches: [
    { restaurantId: 'r1', name: 'Bandra', city: 'Mumbai', access: 'full', live: true, data: { orders: 1, netSales: 300, itemSales: 300, discounts: 0, cancelled: 0, cancelledAmount: 0, aov: 300 } },
    { restaurantId: 'r2', name: 'Powai', city: 'Mumbai', access: 'view', live: true, data: { orders: 1, netSales: 200, itemSales: 220, discounts: 20, cancelled: 0, cancelledAmount: 0, aov: 200 } },
  ],
};

const itemsPayload = {
  type: 'items',
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: { items: [{ name: 'Tea', qty: 3, revenue: 500 }] },
  branches: [
    { restaurantId: 'r1', name: 'Bandra', city: 'Mumbai', access: 'full', live: true, data: { items: [{ name: 'Tea', qty: 2, revenue: 300 }] } },
    { restaurantId: 'r2', name: 'Powai', city: 'Mumbai', access: 'view', live: true, data: { items: [{ name: 'Tea', qty: 1, revenue: 200 }] } },
  ],
};

describe('SalesReportTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupSalesReport.mockImplementation((type) => {
      if (type === 'items') return Promise.resolve(itemsPayload);
      return Promise.resolve(summaryPayload);
    });
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders combined sales + per-branch rows', async () => {
    render(<MemoryRouter><SalesReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} /></MemoryRouter>);
    expect(await screen.findByText('₹500')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
    expect(screen.getByText('Powai')).toBeInTheDocument();
  });

  it('refetches with type "items" when the Items view is clicked', async () => {
    render(<MemoryRouter><SalesReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} /></MemoryRouter>);
    await screen.findByText('₹500');

    fireEvent.click(screen.getByRole('button', { name: /Items/i }));

    await waitFor(() => {
      expect(getGroupSalesReport).toHaveBeenCalledWith('items', '2026-07-12', '2026-07-12');
    });
    expect(await screen.findByText('Tea')).toBeInTheDocument();
  });

  it('exports CSV via window.open with the sales export URL', async () => {
    render(<MemoryRouter><SalesReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} /></MemoryRouter>);
    await screen.findByText('₹500');

    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('/group/reports/export/sales'),
      '_blank'
    );
    expect(window.open).toHaveBeenCalledWith(expect.stringContaining('format=csv'), '_blank');
  });
});
