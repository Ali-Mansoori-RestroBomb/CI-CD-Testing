import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupDiscountsReport: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupDiscountsReport } from '../../../api/group.js';
import DiscountsTab from './DiscountsTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  totals: { discountTotal: 4200, cancelledCount: 3, cancelledAmount: 900, refundedCount: 1, refundedAmount: 300, branchCount: 1 },
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      discountTotal: 4200,
      discountedOrders: 20,
      cancelledCount: 3,
      cancelledAmount: 900,
      refundedCount: 1,
      refundedAmount: 300,
    },
  ],
};

describe('DiscountsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupDiscountsReport.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders totals and a branch name', async () => {
    render(
      <MemoryRouter>
        <DiscountsTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect((await screen.findAllByText('Bandra')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/4,200/).length).toBeGreaterThan(0);
  });

  it('exports CSV via window.open with the discounts export URL', async () => {
    render(
      <MemoryRouter>
        <DiscountsTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    await screen.findAllByText('Bandra');
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('/group/reports/export/discounts'),
      '_blank'
    );
    expect(window.open).toHaveBeenCalledWith(expect.stringContaining('format=csv'), '_blank');
  });
});
