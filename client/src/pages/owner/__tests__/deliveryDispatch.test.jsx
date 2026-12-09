import { describe, it, expect } from 'vitest';
import { getNextAction } from '../OrdersPage.jsx';

const base = { orderType: 'delivery', delivery: { riderId: 'r1', riderName: 'Ravi' } };

describe('getNextAction — delivery', () => {
  it('offers Send out once a rider is named and the kitchen is ready', () => {
    expect(getNextAction({ ...base, status: 'ready' }))
      .toMatchObject({ label: 'Send out', kind: 'dispatch', early: false });
  });

  it('offers Send out from preparing, flagged early', () => {
    expect(getNextAction({ ...base, status: 'preparing' }))
      .toMatchObject({ label: 'Send out', kind: 'dispatch', early: true });
  });

  it('offers nothing without a rider', () => {
    expect(getNextAction({ orderType: 'delivery', status: 'ready', delivery: {} })).toBeNull();
  });

  it('does not offer Send out twice', () => {
    const dispatched = { ...base, status: 'out_for_delivery', delivery: { ...base.delivery, dispatchedAt: '2026-08-01T10:00:00Z' } };
    expect(getNextAction(dispatched)).toMatchObject({ label: 'Delivered ✓', next: 'delivered' });
  });

  it('leaves dine-in and counter untouched', () => {
    expect(getNextAction({ orderType: 'counter', status: 'ready' }))
      .toMatchObject({ label: 'Served ✓', next: 'served' });
    expect(getNextAction({ orderType: 'dine_in', status: 'ready' }))
      .toMatchObject({ label: 'Served ✓', next: 'served' });
  });
});
