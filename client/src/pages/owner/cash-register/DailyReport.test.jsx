import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import DailyReport from './DailyReport.jsx';
import { getDailyReport } from '../../../api/cashRegister.js';

vi.mock('../../../api/cashRegister.js', () => ({ getDailyReport: vi.fn() }));

const base = {
  hasData: true, restaurantName: '9 Teas Virar', date: new Date().toISOString(), status: 'closed',
  dining: { total: 2983, cash: 1000, upi: 1983, card: 0, online: 0, unpaid: 0 },
  online: { swiggy: 0, zomato: 0 },
  expenses: { groups: [], total: 200 }, personalUse: { items: [], total: 0 }, deposits: 0, discounts: 220,
  internal: { total: { count: 0, cost: 0, menu: 0 }, byReason: [], byStaff: [], byDish: [], lines: [] },
  cash: { openingFloat: 500, cashSales: 1000, discounts: 220, deposits: 0, expenses: 200, personalUse: 0, cashInHand: 1300, cashInDrawer: 1300, variance: 0 },
};

beforeEach(() => vi.clearAllMocks());

describe('DailyReport — header date', () => {
  it('renders a YYYY-MM-DD business date as that calendar day', async () => {
    getDailyReport.mockResolvedValue({ data: { ...base, date: '2026-10-28' } });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(document.body.textContent).toContain('28 Oct 2026');
  });
});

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

describe('DailyReport — CASH block labels', () => {
  it('names the computed line "Total" and the counted line "Cash in hand"', async () => {
    getDailyReport.mockResolvedValue({ data: { ...base, extendedReport: false } });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.getByText('Total')).toBeTruthy();
    expect(screen.getByText('Cash in hand')).toBeTruthy();
    // the old wording is gone — it collided with the cumulative two-pool figure
    expect(screen.queryByText(/Total cash in hand/)).toBeNull();
    expect(screen.queryByText(/Cash in drawer/)).toBeNull();
  });
});

describe('DailyReport — merged give-away ledger', () => {
  const withLines = {
    ...base,
    internal: {
      total: { count: 2, cost: 0, menu: 659 },
      byReason: [{ reason: 'staff_meal', count: 2, cost: 0, menu: 659 }],
      byStaff: [], byDish: [],
      lines: [
        { orderId: 'o1', at: base.date, staffName: 'Anita Patel', reason: 'staff_meal', cost: 0, menu: 379, items: [{ name: 'Pasta in Pink Sauce', qty: 1, menu: 279 }, { name: 'Omelette', qty: 1, menu: 100 }] },
        { orderId: 'o2', at: base.date, staffName: 'Unknown', reason: 'staff_meal', cost: 0, menu: 280, items: [{ name: 'Omelette', qty: 1, menu: 100 }, { name: 'Cappuccino', qty: 1, menu: 180 }] },
      ],
    },
  };

  it('renders one ticket-grouped table instead of the three breakdowns', async () => {
    getDailyReport.mockResolvedValue({ data: withLines });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Bogus punch \(not sales\)/i)).toBeTruthy());

    // ticket headers carry staff + reason together — the thing the 3 tables could not say
    expect(screen.getByText(/Anita Patel · Staff meal/)).toBeTruthy();
    expect(screen.getByText(/Unknown · Staff meal/)).toBeTruthy();
    // dish rows sit under their ticket
    expect(screen.getByText(/Pasta in Pink Sauce/)).toBeTruthy();
    expect(screen.getAllByText(/Omelette/).length).toBe(2);
    expect(screen.getByText(/Total bogus punch/)).toBeTruthy();

    // the separate by-dish / by-staff tables are gone
    expect(screen.queryByText(/Bogus punch — by dish/i)).toBeNull();
    expect(screen.queryByText(/^By staff$/i)).toBeNull();
  });

  it('hides the block entirely when nothing was given away', async () => {
    getDailyReport.mockResolvedValue({ data: base });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText(/Bogus punch \(not sales\)/i)).toBeNull();
  });
});

describe('DailyReport — share the PDF on WhatsApp', () => {
  it('hands the report PDF to the OS share sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    // mobile: WhatsApp is an OS share target there
    vi.stubGlobal('navigator', { ...navigator, userAgentData: { mobile: true }, canShare: () => true, share });
    getDailyReport.mockResolvedValue({ data: base });

    render(<DailyReport rid="r1" onClose={() => {}} />);
    const btn = await screen.findByRole('button', { name: /share on whatsapp/i });
    fireEvent.click(btn);

    await waitFor(() => expect(share).toHaveBeenCalled());
    const arg = share.mock.calls[0][0];
    expect(arg.files[0].type).toBe('application/pdf');
    expect(arg.files[0].name).toMatch(/^daily-report-9-teas-virar-/);
    vi.unstubAllGlobals();
  });

  it('on desktop downloads the PDF and points at the WhatsApp Web tab', async () => {
    const open = vi.fn();
    // desktop: canShare is true on macOS Chrome, but WhatsApp is not in that sheet
    vi.stubGlobal('navigator', { ...navigator, userAgentData: { mobile: false }, canShare: () => true, share: vi.fn() });
    vi.stubGlobal('open', open);
    getDailyReport.mockResolvedValue({ data: base });

    render(<DailyReport rid="r1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /share on whatsapp/i }));

    await waitFor(() => expect(screen.getByText(/drag it into the whatsapp web tab/i)).toBeTruthy());
    expect(open).toHaveBeenCalledWith('https://web.whatsapp.com', '_blank', 'noopener');
    vi.unstubAllGlobals();
  });

  it('shows no share button until the report has loaded', () => {
    getDailyReport.mockReturnValue(new Promise(() => {}));
    render(<DailyReport rid="r1" onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /share on whatsapp/i })).toBeNull();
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

describe('DailyReport — cash envelope lines', () => {
  it('shows "Deposited to bank" when envelopeDeposited > 0', async () => {
    getDailyReport.mockResolvedValue({
      data: { ...base, cash: { ...base.cash, envelopeDeposited: 710 } },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.getByText(/Deposited to bank/)).toBeTruthy();
    expect(screen.getByText((t) => t.includes('710'))).toBeTruthy();
  });

  it('hides "Deposited to bank" when envelopeDeposited is 0 or absent', async () => {
    getDailyReport.mockResolvedValue({ data: base });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText(/Deposited to bank/)).toBeNull();
  });

  it('shows "Envelope balance" when envelopeBalance is set (including zero)', async () => {
    getDailyReport.mockResolvedValue({
      data: { ...base, cash: { ...base.cash, envelopeBalance: 0 } },
    });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.getByText(/Envelope balance \(now\)/)).toBeTruthy();
  });

  it('envelope on: "Cash to envelope (this close)" replaces "Cash to bank", envelope lines come after it', async () => {
    getDailyReport.mockResolvedValue({
      data: {
        ...base, extendedReport: true, grandTotalSale: 2983,
        cash: { ...base.cash, retainedFloat: 500, cashToBank: 800, envelopeDeposited: 710, envelopeBalance: 1200 },
      },
    });
    const { container } = render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Cash to envelope \(this close\)/)).toBeTruthy());
    expect(screen.queryByText(/Cash to bank/)).toBeNull();
    const text = container.textContent;
    const iFloat = text.indexOf('Drawer (float kept for tomorrow)');
    const iEnv = text.indexOf('Cash to envelope (this close)');
    const iDep = text.indexOf('Deposited to bank');
    const iBal = text.indexOf('Envelope balance (now)');
    expect(iFloat).toBeGreaterThan(-1);
    expect(iEnv).toBeGreaterThan(iFloat);
    expect(iDep).toBeGreaterThan(iEnv);
    expect(iBal).toBeGreaterThan(iDep);
  });

  it('hides "Envelope balance" when it is not present', async () => {
    getDailyReport.mockResolvedValue({ data: base });
    render(<DailyReport rid="r1" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Total Dining Sale/)).toBeTruthy());
    expect(screen.queryByText(/Envelope balance/)).toBeNull();
  });
});
