import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../api/expenses.js', () => ({ voidExpense: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../../api/cashRegister.js', () => ({ getDailyReport: vi.fn() }));

import EntriesList from '../EntriesList.jsx';
import DrawerSummary from '../DrawerSummary.jsx';
import OnlineDrawer from '../OnlineDrawer.jsx';
import DailyReport from '../DailyReport.jsx';
import { getDailyReport } from '../../../../api/cashRegister.js';
import { dailyReportSections } from '../dailyReportPdf.js';

describe('supplier payments on the cash register', () => {
  it('shows a supplier payment as money out, tagged Supplier', () => {
    render(<EntriesList entries={[{ id: 'p1', kind: 'supplier_payment', channel: 'cash', mode: 'cash', title: 'Paid Vasundhra', label: 'Paid Vasundhra', amount: 5000, at: '2026-10-07T06:00:00Z' }]} />);
    expect(screen.getByText('Paid Vasundhra')).toBeInTheDocument();
    expect(screen.getByText('Supplier')).toBeInTheDocument();
    expect(screen.getByText(/−\s?₹5,000|-₹5,000/)).toBeInTheDocument();
  });

  it('hides void controls for supplier payments even when the caller can operate', () => {
    render(<EntriesList entries={[{ id: 'p1', kind: 'supplier_payment', channel: 'cash', mode: 'cash', title: 'Paid Vasundhra', label: 'Paid Vasundhra', amount: 5000, at: '2026-10-07T06:00:00Z' }]} canOperate />);
    expect(screen.queryByRole('button', { name: /void entry/i })).not.toBeInTheDocument();
  });

  it('filters to Supplier only', async () => {
    const entries = [
      { id: 'p1', kind: 'supplier_payment', channel: 'cash', mode: 'cash', title: 'Paid Vasundhra', amount: 5000, at: '2026-10-07T06:00:00Z' },
      { id: 'e1', kind: 'expense', channel: 'cash', title: 'Gas', category: 'Utilities', amount: 700, at: '2026-10-07T05:00:00Z' },
    ];
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<EntriesList entries={entries} />);
    await userEvent.click(screen.getByRole('button', { name: /supplier payments/i }));
    expect(screen.getByText('Paid Vasundhra')).toBeInTheDocument();
    expect(screen.queryByText('Gas')).not.toBeInTheDocument();
  });
});

describe('supplier payments in the current-shift drawer breakdown', () => {
  it('DrawerSummary shows the cash paid to suppliers so the breakdown reconciles to Expected', () => {
    render(<DrawerSummary current={{ openingFloat: 500, cash: { sales: 1000, deposits: 0, expenses: 0, withdrawals: 0, supplierPayments: 5000, expected: -3500 } }} />);
    expect(screen.getByText('Paid to suppliers')).toBeInTheDocument();
    expect(screen.getByText('₹5,000')).toBeInTheDocument();
  });

  it('OnlineDrawer shows digital (UPI/bank/card) supplier payments under Digital out', () => {
    render(<OnlineDrawer digital={{ upi: 0, card: 0, online: 0, total: 0 }} digitalOut={{ total: 2000, expenses: 0, withdrawals: 0, supplierPayments: 2000 }} />);
    expect(screen.getByText('Digital out · supplier payments')).toBeInTheDocument();
    expect(screen.getByText('−₹2,000')).toBeInTheDocument();
  });
});

describe('supplier payments on the daily report screen', () => {
  const base = {
    hasData: true, restaurantName: '9 Teas Virar', date: new Date().toISOString(), status: 'closed',
    dining: { total: 2983, cash: 1000, upi: 1983, card: 0, online: 0, unpaid: 0 },
    online: { swiggy: 0, zomato: 0 },
    expenses: { groups: [], total: 200 }, personalUse: { items: [], total: 0 }, deposits: 0, discounts: 0,
    internal: { total: { count: 0, cost: 0, menu: 0 }, byReason: [], byStaff: [], byDish: [], lines: [] },
    cash: { openingFloat: 500, cashSales: 1000, discounts: 0, deposits: 0, expenses: 200, personalUse: 0, supplierPayments: 5000, cashInHand: -3700, cashInDrawer: -3700, variance: 0 },
    supplierPayments: [{ name: 'Vasundhra', amount: 5000, mode: 'cash', fromReserve: false }],
  };

  it('shows a "Paid to suppliers" line in the Cash block and the named supplier underneath', async () => {
    getDailyReport.mockResolvedValue({ data: base });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.getByText('− Paid to suppliers')).toBeInTheDocument();
    expect(screen.getByText('Vasundhra')).toBeInTheDocument();
  });

  it('omits the line when nothing was paid to suppliers today', async () => {
    getDailyReport.mockResolvedValue({ data: { ...base, cash: { ...base.cash, supplierPayments: 0 }, supplierPayments: [] } });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText('− Paid to suppliers')).not.toBeInTheDocument();
  });

  it('shows the Digital block for a cash-only day whose only digital activity is a supplier payment', async () => {
    getDailyReport.mockResolvedValue({
      data: {
        ...base,
        cash: { ...base.cash, supplierPayments: 0 },
        supplierPayments: [],
        digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, supplierPayments: 650, netToBank: -650 },
      },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.getByText(/Digital \(UPI \/ Card\)/)).toBeInTheDocument();
    expect(screen.getByText('− Paid to suppliers (digital)')).toBeInTheDocument();
    expect(screen.getByText('₹650')).toBeInTheDocument();
  });
});

describe('supplier payments in the daily report PDF sections', () => {
  const base = {
    restaurantName: 'Sip & Kush', date: '2026-10-07T00:00:00.000Z', status: 'closed',
    dining: { total: 1000, cash: 1000, upi: 0, card: 0, online: 0, unpaid: 0 },
    online: { swiggy: 0, zomato: 0 },
    expenses: { groups: [], total: 0 }, personalUse: { items: [], total: 0 },
    cash: { openingFloat: 500, cashSales: 1000, deposits: 0, expenses: 0, personalUse: 0, supplierPayments: 5000, cashInHand: -3500, cashInDrawer: null, variance: null },
    digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, supplierPayments: 0, netToBank: 0 },
    internal: { total: { count: 0, cost: 0, menu: 0 }, lines: [] },
    supplierPayments: [{ name: 'Vasundhra', amount: 5000, mode: 'cash', fromReserve: true }],
  };

  it('adds a "- Paid to suppliers" row in Cash, in rupee-free "Rs." form', () => {
    const cash = dailyReportSections(base).find((s) => s.title === 'Cash');
    expect(cash.rows).toContainEqual(['- Paid to suppliers', 'Rs. 5,000']);
  });

  it('adds a Supplier payments section listing the supplier, mode and reserve note', () => {
    const section = dailyReportSections(base).find((s) => s.title === 'Supplier payments');
    expect(section).toBeTruthy();
    expect(section.rows[0][0]).toMatch(/Vasundhra.*\(from reserve\)/);
    expect(section.rows[0][1]).toBe('Rs. 5,000');
  });

  it('omits the Cash row and the section when nothing was paid', () => {
    const noPayments = { ...base, cash: { ...base.cash, supplierPayments: 0 }, supplierPayments: [] };
    const cash = dailyReportSections(noPayments).find((s) => s.title === 'Cash');
    expect(cash.rows.map((r) => r[0])).not.toContain('- Paid to suppliers');
    expect(dailyReportSections(noPayments).find((s) => s.title === 'Supplier payments')).toBeUndefined();
  });

  it('includes the Digital section for a cash-only day whose only digital activity is a supplier payment', () => {
    const cashOnlyWithDigitalSupplierPayment = {
      ...base,
      cash: { ...base.cash, supplierPayments: 0 },
      supplierPayments: [],
      digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, supplierPayments: 650, netToBank: -650 },
    };
    const digital = dailyReportSections(cashOnlyWithDigitalSupplierPayment).find((s) => s.title === 'Digital (UPI / Card)');
    expect(digital).toBeTruthy();
    expect(digital.rows).toContainEqual(['- Paid to suppliers (digital)', 'Rs. 650']);
  });

  it('places the Supplier payments section right after Cash, matching the on-screen order', () => {
    const titles = dailyReportSections(base).map((s) => s.title);
    expect(titles.indexOf('Supplier payments')).toBe(titles.indexOf('Cash') + 1);
  });
});
