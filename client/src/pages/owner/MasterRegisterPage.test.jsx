import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RestaurantProvider } from '../../context/RestaurantContext.jsx';

const fetchMock = vi.fn();
const cashPosMock = vi.fn();
vi.mock('../../api/reports.js', () => ({
  fetchMasterRegister: (...a) => fetchMock(...a),
  fetchCashPosition: (...a) => cashPosMock(...a),
}));
vi.mock('../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }) }));
vi.mock('./cash-register/DailyReport.jsx', () => ({ default: ({ shiftId }) => <div data-testid="daily-report">DR:{shiftId}</div> }));
const downloadCsvMock = vi.fn();
vi.mock('../../utils/downloadCsv.js', () => ({ downloadCsv: (...a) => downloadCsvMock(...a) }));

import MasterRegisterPage from './MasterRegisterPage.jsx';

const growth = { plan: { tier: 'growth', isActive: true } };
const DATA = {
  month: '2026-07', timezone: 'Asia/Kolkata',
  statement: {
    in: { sales: 500, byMethod: { cash: 300, upi: 200, card: 0, online: 0, unpaid: 0 }, depositsIn: 0 },
    out: { expCash: 400, expDigital: 250, personalUse: 300, bankOut: 2000 },
    giveaways: { discounts: 120, internalMenu: 150, internalCount: 1, cancelledAmount: 500, cancelledCount: 1 },
    cashAudit: { expected: 5000, counted: 4150, variance: -850, daysNotCounted: 1, daysNeverOpened: 1, floatBreaks: 1 },
  },
  days: [
    { date: '2026-07-01', status: 'clean', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's1', closedByName: 'Ramesh', openingFloat: 1000, sales: 500, byMethod: { cash: 300, upi: 200, card: 0, online: 0, unpaid: 0 }, orderCount: 2, cashExpected: 5000, cashCounted: 5000, variance: 0, expCash: 400, expDigital: 250, personalUse: 300, depositsIn: 0, bankOut: 0, discounts: 120, internalMenu: 150, internalCount: 1, cancelledAmount: 500, cancelledCount: 1 },
    { date: '2026-07-02', status: 'variance', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's2', closedByName: 'Ramesh', openingFloat: 1000, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: 6000, cashCounted: 5150, variance: -850, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-03', status: 'not_counted', flags: { autoClosed: true, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's3', closedByName: 'System', openingFloat: 1000, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: 4000, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-04', status: 'never_opened', flags: { autoClosed: false, neverOpened: true, floatBreak: false, floatGap: null }, shiftId: null, closedByName: null, openingFloat: null, sales: 900, byMethod: { cash: 900, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 1, cashExpected: null, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-05', status: 'off', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: null, closedByName: null, openingFloat: null, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: null, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
  ],
  leaks: {
    discountsByStaff: [{ name: 'Suresh', amount: 120, bills: 1 }],
    internalByStaff: [{ staffName: 'Amit', count: 1, menu: 150, cost: 60 }],
    internalByReason: [{ reason: 'staff_meal', count: 1, menu: 150, cost: 60 }],
    internalByDish: [{ name: 'Samosa', count: 1, qty: 2, menu: 100 }],
    creditPOs: { items: [{ poId: 'p1', supplierName: 'VeggieCo', amount: 3200, receivedAt: '2026-07-06T11:00:00.000Z' }], total: 3200 },
  },
};

beforeEach(() => {
  fetchMock.mockReset(); fetchMock.mockResolvedValue(DATA);
  cashPosMock.mockReset();
  cashPosMock.mockResolvedValue({ cashInHand: { total: 7500, today: 1000 }, cashInBank: { total: 13000, today: 5000 }, float: 2000 });
});

const renderPage = () => render(
  <RestaurantProvider restaurant={growth}><MasterRegisterPage /></RestaurantProvider>
);

describe('MasterRegisterPage', () => {
  it('shows the two-pool cash-position panel (hand + bank totals + float)', async () => {
    renderPage();
    await waitFor(() => expect(cashPosMock).toHaveBeenCalled());
    expect(await screen.findByText('Cash in hand')).toBeInTheDocument();
    expect(screen.getByText('Cash in bank')).toBeInTheDocument();
    expect(screen.getByText('₹7,500')).toBeInTheDocument();   // cash-in-hand total
    expect(screen.getByText('₹13,000')).toBeInTheDocument();  // cash-in-bank total
    expect(screen.getByText('Float (fixed)')).toBeInTheDocument();
  });

  it('fetches the month and renders one row per day with statuses', async () => {
    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(await screen.findByText('NOT COUNTED')).toBeInTheDocument();
    expect(screen.getByText('NO REGISTER')).toBeInTheDocument();
    expect(screen.getAllByText('−850').length).toBe(2);         // statement card + day-2 row, minus-signed
    expect(screen.getAllByText('Ramesh').length).toBe(2);       // days 1 and 2
  });

  it('clicking a closed day opens the DailyReport with its shiftId', async () => {
    renderPage();
    const [row] = await screen.findAllByText('Ramesh');         // first Ramesh row = day 1 (s1)
    fireEvent.click(row.closest('tr'));
    expect(await screen.findByTestId('daily-report')).toHaveTextContent('DR:s1');
  });

  it('shows the upgrade alert when the plan lacks shiftReports', () => {
    render(
      <RestaurantProvider restaurant={{ plan: { tier: 'starter', isActive: true } }}><MasterRegisterPage /></RestaurantProvider>
    );
    expect(screen.getByText(/Growth plans and above/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders leak panels and exports CSV', async () => {
    renderPage();
    expect(await screen.findByText('Suresh')).toBeInTheDocument();       // discounts by staff
    expect(screen.getByText('Amit')).toBeInTheDocument();                // internal by staff
    expect(screen.getByText('Bogus punch — by dish')).toBeInTheDocument(); // dish breakdown panel
    expect(screen.getByText('Samosa')).toBeInTheDocument();              // given-away dish
    expect(screen.getByText('VeggieCo')).toBeInTheDocument();            // credit POs
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(downloadCsvMock).toHaveBeenCalledOnce();
    const [filename, csv] = downloadCsvMock.mock.calls[0];
    expect(filename).toBe('master-register-2026-07.csv');
    expect(csv).toContain('2026-07-01');
    expect(csv).toContain('NOT COUNTED');
  });
  it('shows "Paid to suppliers" per close, in the Money out total and the CSV', async () => {
    const data = JSON.parse(JSON.stringify(DATA));
    data.statement.out.supplierPayments = 1234;
    data.days[0].supplierPayments = 1234;
    fetchMock.mockResolvedValue(data);
    renderPage();
    expect(await screen.findByRole('columnheader', { name: 'Paid to suppliers' })).toBeInTheDocument();
    expect(screen.getAllByText('₹1,234').length).toBeGreaterThan(0);
    // Money out = 400 + 250 + 300 + 1234
    expect(screen.getByText('₹2,184')).toBeInTheDocument();
    expect(screen.getByText(/Paid to suppliers ₹1,234/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    const csv = downloadCsvMock.mock.calls.at(-1)[1];
    const [header, day1] = csv.split('\n');
    const cols = header.split(',');
    expect(cols).toContain('Paid to suppliers');
    expect(day1.split(',')[cols.indexOf('Paid to suppliers')]).toBe('1234');
  });
});
