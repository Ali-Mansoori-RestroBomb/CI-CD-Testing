import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  getGroupSalesReport: vi.fn().mockResolvedValue({
    range: { from: '2026-07-12', to: '2026-07-12' },
    totals: { sales: 500, orders: 2, avgOrderValue: 250, branchCount: 2 },
    byPayment: { cash:{orders:1,revenue:300}, upi:{orders:1,revenue:200}, card:{orders:0,revenue:0}, online:{orders:0,revenue:0}, unpaid:{orders:0,revenue:0} },
    byChannel: { dine_in:{orders:0,revenue:0}, delivery:{orders:0,revenue:0}, counter:{orders:2,revenue:500}, room:{orders:0,revenue:0} },
    branches: [ { restaurantId:'r1', name:'Bandra', access:'full', sales:300, orders:1, avgOrderValue:300, live:true }, { restaurantId:'r2', name:'Powai', access:'view', sales:200, orders:1, avgOrderValue:200, live:true } ],
    topItems: [ { name:'Tea', qty:3, sales:500 } ],
  }),
  getGroupExpenseReport: vi.fn().mockResolvedValue({ range:{from:'2026-07-12',to:'2026-07-12'}, totals:{ expense:0, withdrawal:0, deposit:0, net:0, branchCount:2 }, byPaymentMode:{cash:0,upi:0,card:0,bank:0,credit:0}, branches:[] }),
}));

import GroupReports from './GroupReports.jsx';

describe('GroupReports', () => {
  beforeEach(() => vi.clearAllMocks());
  it('renders combined sales KPIs + per-branch rows', async () => {
    render(<GroupReports/>);
    expect(await screen.findByText('Bandra')).toBeInTheDocument();
    expect(screen.getByText('Powai')).toBeInTheDocument();
    expect(screen.getByText('Tea')).toBeInTheDocument();
  });
});
