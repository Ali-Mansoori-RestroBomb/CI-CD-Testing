import { describe, it, expect, vi } from 'vitest';
import {
  dailyReportSections, dailyReportCaption, dailyReportFilename,
  buildDailyReportPdf, shareDailyReportPdf,
} from './dailyReportPdf.js';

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

const titles = (r) => dailyReportSections(r).map((s) => s.title);
const section = (r, t) => dailyReportSections(r).find((s) => s.title === t);
const flat = (r) => dailyReportSections(r).flatMap((s) => s.rows.map((row) => row.join(' ')));

describe('dailyReportSections', () => {
  it('writes money as "Rs." — jsPDF helvetica has no rupee glyph', () => {
    const all = flat(base).join('\n');
    expect(all).toContain('Rs. 7,180');
    expect(all).not.toContain('₹');
  });

  it('keeps the renamed cash wording', () => {
    const rows = section(base, 'Cash').rows.map((r) => r[0]);
    expect(rows).toContain('Total');
    expect(rows).toContain('Cash in hand');
    expect(rows).not.toContain('Total cash in hand');
    expect(rows).not.toContain('Cash in drawer (counted)');
  });

  it('shows unpaid only when a bill is open', () => {
    expect(flat(base).join()).toMatch(/Unpaid \(open bills\)/);
    expect(flat({ ...base, dining: { ...base.dining, unpaid: 0 } }).join()).not.toMatch(/Unpaid/);
  });

  it('omits sections with nothing to say', () => {
    const t = titles(base);
    expect(t).not.toContain('Online sale (aggregator)');   // both zero
    expect(t).not.toContain('Personal use');               // none
    expect(t).not.toContain('Bogus punch (not sales)');
    expect(t).toContain('Digital (UPI / Card)');           // has activity
  });

  it('drops the digital section on a cash-only day', () => {
    const cashOnly = { ...base, digital: { upiSales: 0, cardSales: 0, onlineSales: 0, salesIn: 0, expenses: 0, withdrawals: 0, netToBank: 0 } };
    expect(titles(cashOnly)).not.toContain('Digital (UPI / Card)');
  });

  it('lists expenses under their category, tagging non-cash modes', () => {
    const rows = section(base, 'Expenses').rows;
    expect(rows[0][0]).toBe('Bakery / Bread');
    expect(rows[1][0]).toMatch(/Bread Loaf \(20 piece\) \[UPI\]/);
    expect(rows[rows.length - 1]).toEqual(['TOTAL EXP', 'Rs. 300']);
  });

  it('renders the give-away ledger grouped by ticket', () => {
    const withGiveaways = {
      ...base,
      internal: {
        total: { count: 2, cost: 0, menu: 659 },
        lines: [{ staffName: 'Anita Patel', reason: 'staff_meal', cost: 0, menu: 379, items: [{ name: 'Pasta', qty: 1, menu: 279 }] }],
      },
    };
    const rows = section(withGiveaways, 'Bogus punch (not sales)').rows;
    expect(rows[0]).toEqual(['Anita Patel · Staff meal', 'Rs. 379']);
    expect(rows[1][0]).toMatch(/Pasta x1/);
    expect(rows[rows.length - 1][0]).toBe('Total bogus punch');
  });

  it('adds the bank-out lines only for the extended report', () => {
    expect(flat(base).join()).not.toMatch(/Cash to bank/);
    const ext = { ...base, extendedReport: true, grandTotalSale: 7180, cash: { ...base.cash, retainedFloat: 500, cashToBank: 4920 } };
    expect(titles(ext)).toContain('Grand total sale');
    expect(flat(ext).join()).toMatch(/Cash to bank Rs. 4,920/);
  });

  it('survives a bare report object', () => {
    expect(() => dailyReportSections({})).not.toThrow();
    expect(dailyReportSections({}).length).toBeGreaterThan(0);
  });

  it('adds "Deposited to bank" only when envelopeDeposited > 0', () => {
    expect(flat(base).join()).not.toMatch(/Deposited to bank/);
    const withDeposit = { ...base, cash: { ...base.cash, envelopeDeposited: 710 } };
    const rows = section(withDeposit, 'Cash').rows;
    expect(rows).toContainEqual(['Deposited to bank', 'Rs. 710']);
  });

  it('adds "Envelope balance" only when envelopeBalance is not null/undefined', () => {
    expect(flat(base).join()).not.toMatch(/Envelope balance/);
    const withBalance = { ...base, cash: { ...base.cash, envelopeBalance: 0 } };
    const rows = section(withBalance, 'Cash').rows;
    expect(rows).toContainEqual(['Envelope balance (now)', 'Rs. 0']);
  });
});

describe('envelope on — labels and order', () => {
  it('relabels Cash to bank and puts the envelope lines after the float/cash-to-envelope lines', () => {
    const r = {
      ...base, extendedReport: true, grandTotalSale: 7180,
      cash: { ...base.cash, retainedFloat: 500, cashToBank: 4920, envelopeDeposited: 710, envelopeBalance: 1200 },
    };
    const labels = section(r, 'Cash').rows.map((x) => x[0]);
    expect(labels).not.toContain('Cash to bank');
    const iFloat = labels.indexOf('Drawer (float kept for tomorrow)');
    const iEnv = labels.indexOf('Cash to envelope (this close)');
    const iDep = labels.indexOf('Deposited to bank');
    const iBal = labels.indexOf('Envelope balance (now)');
    expect(iFloat).toBeGreaterThan(-1);
    expect(iEnv).toBe(iFloat + 1);
    expect(iDep).toBeGreaterThan(iEnv);
    expect(iBal).toBeGreaterThan(iDep);
  });

  it('relabels when only envelopeDeposited is present (past report, no balance)', () => {
    const r = { ...base, extendedReport: true, cash: { ...base.cash, retainedFloat: 500, cashToBank: 4920, envelopeDeposited: 0 } };
    const labels = section(r, 'Cash').rows.map((x) => x[0]);
    expect(labels).toContain('Cash to envelope (this close)');
    expect(labels).not.toContain('Cash to bank');
  });
});

describe('caption + filename', () => {
  it('captions with the store, the date and the open caveat', () => {
    expect(dailyReportCaption(base)).toMatch(/^Sip & Kush — Daily Report \d{2} \w{3} 2026 \(open, so far\)$/);
    expect(dailyReportCaption({ ...base, status: 'closed' })).not.toMatch(/open, so far/);
  });

  it('builds a slugged, dated filename', () => {
    expect(dailyReportFilename(base)).toBe('daily-report-sip-kush-2026-07-29.pdf');
  });

  it('treats a YYYY-MM-DD date as that calendar day in the caption and filename', () => {
    const r = { ...base, date: '2026-10-28' };
    expect(dailyReportCaption(r)).toContain('28 Oct 2026');
    expect(dailyReportFilename(r)).toBe('daily-report-sip-kush-2026-10-28.pdf');
  });
});

describe('buildDailyReportPdf', () => {
  it('produces a real PDF document', () => {
    const doc = buildDailyReportPdf(base);
    expect(doc.internal.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(doc.output('datauristring').startsWith('data:application/pdf')).toBe(true);
  });

  it('paginates a very long day rather than overflowing one page', () => {
    const busy = {
      ...base,
      expenses: { groups: [{ category: 'Groceries', items: Array.from({ length: 120 }, (_, i) => ({ name: `Item ${i}`, amount: 100 })) }], total: 12000 },
    };
    expect(buildDailyReportPdf(busy).internal.getNumberOfPages()).toBeGreaterThan(1);
  });
});

describe('shareDailyReportPdf', () => {
  const mobile = (extra = {}) => ({ userAgentData: { mobile: true }, canShare: () => true, share: vi.fn().mockResolvedValue(undefined), ...extra });
  const desktop = (extra = {}) => ({ userAgentData: { mobile: false }, canShare: () => true, share: vi.fn(), ...extra });

  it('uses the OS share sheet on mobile, where WhatsApp is a share target', async () => {
    const nav = mobile();
    expect(await shareDailyReportPdf(base, { nav, openWindow: vi.fn() })).toBe('shared');

    const arg = nav.share.mock.calls[0][0];
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0].name).toBe('daily-report-sip-kush-2026-07-29.pdf');
    expect(arg.files[0].type).toBe('application/pdf');
    expect(arg.text).toContain('Sip & Kush');
  });

  it('does not fall back to a download when the user dismisses the sheet', async () => {
    const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    const openWindow = vi.fn();
    const nav = mobile({ share: vi.fn().mockRejectedValue(abort) });
    expect(await shareDailyReportPdf(base, { nav, openWindow })).toBe('cancelled');
    expect(openWindow).not.toHaveBeenCalled();
  });

  // macOS/Windows DO open a share sheet, but WhatsApp is not a registered target there,
  // so canShare() alone must not decide — the desktop path downloads + opens WhatsApp Web.
  it('on desktop downloads the PDF and opens WhatsApp Web, even though canShare is true', async () => {
    const openWindow = vi.fn();
    const nav = desktop();
    expect(await shareDailyReportPdf(base, { nav, openWindow })).toBe('whatsapp-web');
    expect(nav.share).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('https://web.whatsapp.com');
  });

  it('treats a desktop UA string as desktop when userAgentData is missing (Safari/Firefox)', async () => {
    const openWindow = vi.fn();
    const nav = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1', canShare: () => true, share: vi.fn() };
    expect(await shareDailyReportPdf(base, { nav, openWindow })).toBe('whatsapp-web');
    expect(nav.share).not.toHaveBeenCalled();
  });

  it('still takes the sheet on an Android UA string', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const nav = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120', canShare: () => true, share };
    expect(await shareDailyReportPdf(base, { nav, openWindow: vi.fn() })).toBe('shared');
    expect(share).toHaveBeenCalled();
  });

  it('falls back to the WhatsApp Web path when the browser cannot share files at all', async () => {
    const openWindow = vi.fn();
    const nav = { userAgentData: { mobile: true }, canShare: () => false };
    expect(await shareDailyReportPdf(base, { nav, openWindow })).toBe('whatsapp-web');
    expect(openWindow).toHaveBeenCalledWith('https://web.whatsapp.com');
  });
});
