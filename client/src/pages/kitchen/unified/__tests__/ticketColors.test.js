import { describe, it, expect } from 'vitest';
import { isPaid, ticketBucket, ticketBand, TICKET_PALETTE, TICKET_BUCKETS, DEFAULT_TICKET_COLORS } from '../ticketColors.js';

const on = { enabled: true };
describe('ticketBucket', () => {
  it('sorts an order into its bucket', () => {
    expect(ticketBucket({ orderType: 'dine_in' })).toBe('dineIn');
    expect(ticketBucket({ orderType: 'counter' })).toBe('counter');
    expect(ticketBucket({ orderType: 'counter', intake: 'kiosk' })).toBe('counter');
    expect(ticketBucket({ orderType: 'delivery' })).toBe('delivery');
  });
  it('the more specific bucket wins', () => {
    expect(ticketBucket({ orderType: 'counter', intake: 'kiosk', isTakeaway: true })).toBe('takeaway');
    expect(ticketBucket({ orderType: 'dine_in', isTakeaway: true })).toBe('takeaway');
    expect(ticketBucket({ orderType: 'delivery', source: 'swiggy' })).toBe('aggregator');
    expect(ticketBucket({ orderType: 'delivery', source: 'zomato', isTakeaway: true })).toBe('aggregator');
  });
});

describe('ticketBand', () => {
  it('nothing when the store has not turned it on, so the ticket stays as it is today', () => {
    expect(ticketBand({ orderType: 'counter' }, undefined)).toBeNull();
    expect(ticketBand({ orderType: 'counter' }, { enabled: false, counter: 'red' })).toBeNull();
  });
  it("uses the store's colour for the bucket, else the default", () => {
    expect(ticketBand({ orderType: 'counter' }, { enabled: true, counter: 'red' }).color).toBe(TICKET_PALETTE.red);
    expect(ticketBand({ orderType: 'dine_in' }, on).color).toBe(TICKET_PALETTE[DEFAULT_TICKET_COLORS.dineIn]);
  });
  it('an unknown colour falls back to the default rather than no colour', () => {
    expect(ticketBand({ orderType: 'dine_in' }, { enabled: true, dineIn: 'chartreuse' }).color).toBe(TICKET_PALETTE[DEFAULT_TICKET_COLORS.dineIn]);
  });
  it('paid only when the order really is paid', () => {
    expect(ticketBand({ orderType: 'counter', payment: { status: 'paid' } }, on).paid).toBe(true);
    for (const payment of [undefined, { status: 'pending' }, { status: 'created' }, { status: 'failed' }, { status: 'refunded' }]) {
      expect(ticketBand({ orderType: 'counter', payment }, on).paid).toBe(false);
    }
  });
  it('a paymentMethod alone is not paid: it can be stamped before the money lands', () => {
    expect(ticketBand({ orderType: 'counter', paymentMethod: 'cash' }, on).paid).toBe(false);
  });
});

describe('the palette', () => {
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  it('white text is readable on every colour (WCAG AA, 4.5:1)', () => {
    for (const [name, hex] of Object.entries(TICKET_PALETTE)) {
      expect(1.05 / (lum(hex) + 0.05), name).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('every bucket has a label and a default from the palette', () => {
    for (const b of TICKET_BUCKETS) {
      expect(b.label).toBeTruthy();
      expect(TICKET_PALETTE[DEFAULT_TICKET_COLORS[b.key]]).toBeTruthy();
    }
  });
});

describe('isPaid', () => {
  it('only a paid status counts', () => {
    expect(isPaid({ payment: { status: 'paid' } })).toBe(true);
    for (const o of [{}, { payment: {} }, { payment: { status: 'pending' } }, { paymentMethod: 'cash' }, null]) expect(isPaid(o)).toBe(false);
  });
});
