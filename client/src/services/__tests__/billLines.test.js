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

  it('does not merge across a variant, a note or a modifier', () => {
    expect(mergeBillLines([roti(1), roti(1, { variantLabel: 'Half' })])).toHaveLength(2);
    expect(mergeBillLines([roti(1), roti(1, { instructions: 'no ghee' })])).toHaveLength(2);
    expect(mergeBillLines([roti(1), roti(1, { selectedModifiers: [{ label: 'Extra butter' }] })])).toHaveLength(2);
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
