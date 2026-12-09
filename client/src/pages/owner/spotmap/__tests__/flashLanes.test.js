import { describe, it, expect } from 'vitest';
import { splitFlashLanes } from '../flashLanes.js';

let n = 0;
const order = (over = {}) => ({ _id: `o${++n}`, status: 'received', payment: {}, total: 10, ...over });

describe('splitFlashLanes', () => {
  it('puts unpaid orders on the open-tabs lane', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([order({ status: 'preparing' })]);
    expect(openTabs).toHaveLength(1);
    expect(paidWaiting).toHaveLength(0);
  });

  it('keeps an unpaid SERVED order on open tabs — they ate, they still owe', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([order({ status: 'served' })]);
    expect(openTabs).toHaveLength(1);
    expect(paidWaiting).toHaveLength(0);
  });

  it('puts paid, uncollected orders on the paid-waiting lane', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([
      order({ status: 'ready', payment: { status: 'paid' } }),
    ]);
    expect(openTabs).toHaveLength(0);
    expect(paidWaiting).toHaveLength(1);
  });

  it('drops a paid order once it is marked collected (served)', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([
      order({ status: 'served', payment: { status: 'paid' } }),
    ]);
    expect(openTabs).toHaveLength(0);
    expect(paidWaiting).toHaveLength(0);
  });

  it('splits a mixed counter in one pass', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([
      order({ status: 'preparing' }),
      order({ status: 'ready', payment: { status: 'paid' } }),
      order({ status: 'served' }),
      order({ status: 'served', payment: { status: 'paid' } }),
      order({ status: 'received', payment: { status: 'partial' } }),
    ]);
    expect(openTabs).toHaveLength(3);
    expect(paidWaiting).toHaveLength(1);
  });

  it('preserves input order within each lane', () => {
    const a = order({ _id: 'first' });
    const b = order({ _id: 'second' });
    expect(splitFlashLanes([a, b]).openTabs.map((o) => o._id)).toEqual(['first', 'second']);
  });

  it('is null-safe', () => {
    expect(splitFlashLanes(undefined)).toEqual({ openTabs: [], paidWaiting: [] });
    expect(splitFlashLanes([])).toEqual({ openTabs: [], paidWaiting: [] });
  });
});
