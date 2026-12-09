import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../api/group.js', () => ({
  getGroupSalesReport: vi.fn().mockResolvedValue({
    type: 'summary',
    range: { from: '2026-07-12', to: '2026-07-12' },
    combined: { orders: 2, netSales: 500, itemSales: 520, discounts: 20, cancelled: 0, cancelledAmount: 0, aov: 250 },
    branches: [
      { restaurantId: 'r1', name: 'Bandra', city: 'Mumbai', access: 'full', live: true, data: { orders: 1, netSales: 300, aov: 300 } },
      { restaurantId: 'r2', name: 'Powai', city: 'Mumbai', access: 'view', live: true, data: { orders: 1, netSales: 200, aov: 200 } },
    ],
  }),
  getGroupExpenseReport: vi.fn().mockResolvedValue({ range:{from:'2026-07-12',to:'2026-07-12'}, totals:{ expense:0, withdrawal:0, deposit:0, net:0, branchCount:2 }, byPaymentMode:{cash:0,upi:0,card:0,bank:0,credit:0}, branches:[] }),
}));

import GroupReports from './GroupReports.jsx';

describe('GroupReports', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the Sales tab by default with combined KPIs + per-branch rows', async () => {
    render(<MemoryRouter><GroupReports/></MemoryRouter>);
    expect(await screen.findByText('₹500')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
    expect(screen.getByText('Powai')).toBeInTheDocument();
  });

  it('switches to the Expenses tab', async () => {
    render(<MemoryRouter><GroupReports/></MemoryRouter>);
    await screen.findByText('₹500');
    fireEvent.click(screen.getByRole('button', { name: /Expenses/i }));
    expect(await screen.findByText('By payment mode')).toBeInTheDocument();
  });
});
