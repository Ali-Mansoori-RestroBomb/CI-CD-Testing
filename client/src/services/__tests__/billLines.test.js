import { describe, it, expect } from 'vitest';
import { mergeBillLines } from '../billLines.js';
import { buildSessionBillBytes } from '../escpos/bill.js';

/**
 * The client mirror of the server's mergeBillLines. Jalaram bill 28 printed
 * "Fulka Roti Ghee" fourteen times — 21 lines for 7 dishes — because a dine-in
 * bill covers the whole session and every round a captain punches adds a line.
 *
 * Both copies must agree: the offline bill printed from a tablet during an
 * outage and the bill printed by the server afterwards are the same document,
 * and a customer who sees both must not see two different-looking bills.
 */
const roti = (qty, extra = {}) => ({ name: 'Fulka Roti Ghee', price: 26, quantity: qty, ...extra });

describe('merging identical bill lines', () => {
  it('folds the same dish from several rounds into one line', () => {
    const out = mergeBillLines([roti(4), { name: 'Kaju Gathiya', price: 198, quantity: 1 }, roti(1), roti(1)]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: 'Fulka Roti Ghee', quantity: 6 });
    expect(out[1]).toMatchObject({ name: 'Kaju Gathiya', quantity: 1 });
  });

  it('keeps the merged line where the dish first appeared', () => {
    const out = mergeBillLines([{ name: 'Kaju Gathiya', price: 198, quantity: 1 }, roti(1), roti(1)]);
    expect(out.map((i) => i.name)).toEqual(['Kaju Gathiya', 'Fulka Roti Ghee']);
  });

  it('never changes the money', () => {
    const src = [roti(4), roti(1), roti(1), { name: 'Chhas', price: 33, quantity: 2 }];
    const sum = (l) => l.reduce((s, i) => s + i.quantity * i.price, 0);
    expect(sum(mergeBillLines(src))).toBe(sum(src));
  });

  it('does not merge two different prices for the same dish', () => {
    expect(mergeBillLines([roti(1), roti(1, { price: 30 })])).toHaveLength(2);
  });

  it('does not merge across a variant or a modifier', () => {
    expect(mergeBillLines([roti(1), roti(1, { variantLabel: 'Half' })])).toHaveLength(2);
    expect(mergeBillLines([roti(1), roti(1, { selectedModifiers: [{ label: 'Extra butter' }] })])).toHaveLength(2);
  });

  it('merges across a kitchen note — the note is for the KOT, not the bill', () => {
    const lines = mergeBillLines([roti(1), roti(1, { instructions: 'no ghee' })]);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(2);
  });

  it('leaves a voided line alone rather than absorbing it', () => {
    const out = mergeBillLines([roti(1), roti(1, { billAdjustment: { voided: true } })]);
    expect(out).toHaveLength(2);
  });

  it('does not mutate the caller\'s items — the same rounds compute the money', () => {
    const src = [roti(4), roti(1)];
    mergeBillLines(src);
    expect(src.map((i) => i.quantity)).toEqual([4, 1]);
  });
});

describe('the offline session bill printed from a tablet', () => {
  it('prints one roti line, not three', () => {
    const bill = {
      invoiceNumber: 'ORD-0028', tableNumber: 56,
      orders: [{ items: [roti(4)] }, { items: [roti(1)] }, { items: [roti(1)] }],
    };
    const text = new TextDecoder('latin1').decode(buildSessionBillBytes(bill, { name: 'Jalaram' }));
    const hits = (text.match(/Fulka Roti Ghee/g) || []).length;
    expect(hits).toBe(1);
    expect(text).toContain('6 x Fulka Roti Ghee');
  });
});

describe('a cancelled dish on a printed bill', () => {
  // La Tinns, 2026-11-13: Fast POS listed cancelled dishes on the customer's
  // bill. The money was right — they are excluded from the total — but the
  // customer still read a line for something they never got. The server has
  // always dropped them (printer.service.js); this path had not.
  const voided = (extra = {}) => ({ ...roti(2), billAdjustment: { voided: true, reason: 'other' }, ...extra });

  it('leaves the cancelled line off the bill', () => {
    const bill = {
      invoiceNumber: 'ORD-0031', tableNumber: 4,
      orders: [{ items: [roti(1), voided()] }],
    };
    const text = new TextDecoder('latin1').decode(buildSessionBillBytes(bill, { name: 'La Tinns' }));
    expect(text).toContain('1 x Fulka Roti Ghee');
    expect((text.match(/Fulka Roti Ghee/g) || []).length).toBe(1);
  });

  it('a bill of nothing but cancelled dishes lists no dishes', () => {
    const bill = { invoiceNumber: 'ORD-0032', orders: [{ items: [voided()] }] };
    const text = new TextDecoder('latin1').decode(buildSessionBillBytes(bill, { name: 'La Tinns' }));
    expect(text).not.toContain('Fulka Roti Ghee');
  });

  it('mergeBillLines still keeps voided lines — only the printed bill hides them', () => {
    // Other callers rely on seeing them, and a voided line must never merge into
    // a live one. The filter belongs to the bill, not to the helper.
    expect(mergeBillLines([roti(1), voided()])).toHaveLength(2);
  });
});
