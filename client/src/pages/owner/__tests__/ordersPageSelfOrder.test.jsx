import { describe, it, expect } from 'vitest';
import { selfOrderBadge } from '../OrdersPage.jsx';

describe('selfOrderBadge', () => {
  it('paid self-order → PAID/success', () => {
    expect(selfOrderBadge({ intake: 'self_qr', total: 260, payment: { status: 'paid' } }))
      .toEqual({ label: 'PAID', tone: 'success' });
  });
  it('unpaid self-order → COLLECT ₹total/warning', () => {
    expect(selfOrderBadge({ intake: 'self_qr', total: 180, payment: { status: 'pending' } }))
      .toEqual({ label: 'COLLECT ₹180', tone: 'warning' });
  });
  it('non-self-order → null', () => {
    expect(selfOrderBadge({ intake: 'pos', total: 100 })).toBeNull();
  });
});
