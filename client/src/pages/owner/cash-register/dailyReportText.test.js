import { describe, it, expect } from 'vitest';
import { dailyReportText } from './dailyReportText.js';

const base = {
  restaurantName: 'Sip & Kush',
  date: '2026-07-29T00:00:00.000Z',
  status: 'open',
  dining: { total: 7180, cash: 4920, upi: 400, card: 0, online: 0, unpaid: 1860 },
  online: { swiggy: 0, zomato: 0 },
  expenses: { groups: [{ category: 'Bakery / Bread', items: [{ name: 'Bread Loaf', qty: 20, unit: 'piece', mode: 'upi', amount: 300 }] }], total: 300 },
  personalUse: { items: [], total: 0 },
  cash: { openingFloat: 500, cashSales: 4920, deposits: 0, expenses: 0, personalUse: 0, discounts: 2420, cashInHand: 5420, cashInDrawer: null, variance: null },
  digital: { upiSales: 400, cardSales: 0, onlineSales: 0, salesIn: 400, expenses: 0, withdrawals: 0, netToBank: 400 },
  internal: { total: { count: 0, cost: 0, menu: 0 }, lines: [] },
};

describe('dailyReportText', () => {
  it('leads with the restaurant, the date and the open-so-far caveat', () => {
    const t = dailyReportText(base);
    expect(t).toContain('Sip & Kush');
    expect(t).toMatch(/Daily Report/);
    expect(t).toMatch(/open, so far/);
  });

  it('drops the open caveat once the day is closed', () => {
    expect(dailyReportText({ ...base, status: 'closed' })).not.toMatch(/open, so far/);
  });

  it('reports dining sale split by tender, with unpaid only when there is some', () => {
    const t = dailyReportText(base);
    expect(t).toMatch(/Total Dining Sale.*7,180/);
    expect(t).toMatch(/Cash.*4,920/);
    expect(t).toMatch(/Unpaid.*1,860/);
    expect(dailyReportText({ ...base, dining: { ...base.dining, unpaid: 0 } })).not.toMatch(/Unpaid/);
  });

  it('carries the cash block using the same wording as the printed report', () => {
    const t = dailyReportText(base);
    expect(t).toMatch(/Opening float.*500/);
    expect(t).toMatch(/Total.*5,420/);
    expect(t).toContain('Cash in hand');
    expect(t).not.toContain('Total cash in hand');   // renamed — must not regress here
    expect(t).not.toContain('Cash in drawer');
  });

  it('lists expenses under their category with the total', () => {
    const t = dailyReportText(base);
    expect(t).toContain('Bakery / Bread');
    expect(t).toMatch(/Bread Loaf/);
    expect(t).toMatch(/300/);
  });

  it('includes the give-away ledger only when something was given away', () => {
    expect(dailyReportText(base)).not.toMatch(/given away/i);
    const withGiveaways = {
      ...base,
      internal: {
        total: { count: 2, cost: 0, menu: 659 },
        lines: [{ orderId: 'o1', staffName: 'Anita Patel', reason: 'staff_meal', cost: 0, menu: 379, items: [{ name: 'Pasta', qty: 1, menu: 279 }, { name: 'Omelette', qty: 1, menu: 100 }] }],
      },
    };
    const t = dailyReportText(withGiveaways);
    expect(t).toMatch(/given away/i);
    expect(t).toMatch(/Anita Patel · Staff meal/);
    expect(t).toMatch(/Pasta/);
    expect(t).toMatch(/659/);
  });

  it('includes the digital block only when there was digital activity', () => {
    expect(dailyReportText(base)).toMatch(/Net to bank.*400/);
    const cashOnly = { ...base, digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, netToBank: 0 } };
    expect(dailyReportText(cashOnly)).not.toMatch(/Net to bank/);
  });

  it('adds the bank-out lines only for the extended report', () => {
    expect(dailyReportText(base)).not.toMatch(/Cash to bank/);
    const ext = { ...base, extendedReport: true, grandTotalSale: 7180, cash: { ...base.cash, retainedFloat: 500, cashToBank: 4920 } };
    const t = dailyReportText(ext);
    expect(t).toMatch(/Cash to bank.*4,920/);
    expect(t).toMatch(/GRAND TOTAL SALE/i);
  });

  it('survives a bare report object without throwing', () => {
    expect(() => dailyReportText({})).not.toThrow();
    expect(dailyReportText({})).toBeTruthy();
  });

  it('stays inside a safe URL length for a busy day', () => {
    const busy = {
      ...base,
      expenses: {
        groups: [{ category: 'Groceries', items: Array.from({ length: 60 }, (_, i) => ({ name: `Item ${i}`, qty: 2, unit: 'kg', amount: 120 })) }],
        total: 7200,
      },
    };
    expect(encodeURIComponent(dailyReportText(busy)).length).toBeLessThan(7000);
  });
});
