import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import DailyReport from './DailyReport.jsx';
import { getDailyReport } from '../../../api/cashRegister.js';

vi.mock('../../../api/cashRegister.js', () => ({ getDailyReport: vi.fn() }));

const base = {
  hasData: true, restaurantName: '9 Teas Virar', date: new Date().toISOString(), status: 'closed',
  dining: { total: 2983, cash: 1000, upi: 1983, card: 0, online: 0, unpaid: 0 },
  online: { swiggy: 0, zomato: 0 },
  expenses: { groups: [], total: 200 }, personalUse: { items: [], total: 0 }, deposits: 0, discounts: 220,
  internal: { total: { count: 0, cost: 0, menu: 0 }, byReason: [], byStaff: [], byDish: [] },
  cash: { openingFloat: 500, cashSales: 1000, discounts: 220, deposits: 0, expenses: 200, personalUse: 0, cashInHand: 1300, cashInDrawer: 1300, variance: 0 },
};

beforeEach(() => vi.clearAllMocks());

describe('DailyReport — extended (9 Teas) lines', () => {
  it('does NOT show Grand Total / Cash to bank when extendedReport is false', async () => {
    getDailyReport.mockResolvedValue({ data: { ...base, extendedReport: false } });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText(/GRAND TOTAL SALE/)).toBeNull();
    expect(screen.queryByText(/Cash to bank/)).toBeNull();
  });

  it('shows Grand Total + Float kept + Cash to bank when extendedReport is true', async () => {
    getDailyReport.mockResolvedValue({
      data: {
        ...base, extendedReport: true, grandTotalSale: 2983,
        cash: { ...base.cash, retainedFloat: 500, cashToBank: 800 },
      },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/GRAND TOTAL SALE/)).toBeTruthy());
    expect(screen.getByText(/Drawer \(float kept for tomorrow\)/)).toBeTruthy();
    expect(screen.getByText(/Cash to bank/)).toBeTruthy();
    // ₹800 bank-out appears in the rendered report.
    expect(screen.getByText((t) => t.includes('800'))).toBeTruthy();
  });
});

describe('DailyReport — digital (UPI/Card) reconciliation', () => {
  it('renders the Digital block with Net to bank when there is digital activity', async () => {
    getDailyReport.mockResolvedValue({
      data: {
        ...base,
        digital: { upiSales: 12400, cardSales: 0, onlineSales: 0, salesIn: 12400, expenses: 1150, withdrawals: 500, netToBank: 10750 },
      },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Digital \(UPI \/ Card\)/)).toBeTruthy());
    expect(screen.getByText(/Net to bank/)).toBeTruthy();
    expect(screen.getByText((t) => t.includes('10,750') || t.includes('10750'))).toBeTruthy();
  });

  it('hides the Digital block for a cash-only day (no digital activity)', async () => {
    getDailyReport.mockResolvedValue({
      data: { ...base, digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, netToBank: 0 } },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText(/Digital \(UPI \/ Card\)/)).toBeNull();
  });
});
