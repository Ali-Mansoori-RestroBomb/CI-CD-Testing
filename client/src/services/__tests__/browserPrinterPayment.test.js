// PAID / UNPAID + PAY AT COUNTER on the browser-printed bill.
//
// Deliberately mirrors server/src/utils/billPaymentState.test.js case for case.
// The two renderers cannot share code (one is server, one is browser), so the
// only thing keeping them honest is matching tests. If you change one, change both.

import { describe, it, expect } from 'vitest';
import { paymentBlockHtml } from '../browserPrinter.js';

describe('paymentBlockHtml', () => {
  it('an unpaid bill says UNPAID — previously it printed nothing', () => {
    const html = paymentBlockHtml({ payment: { status: 'pending' } });
    expect(html).toContain('UNPAID');
    expect(html).not.toContain('>PAID<');
  });

  it('a settled bill says PAID and names the tender', () => {
    const html = paymentBlockHtml({ payment: { status: 'paid' }, paymentMethod: 'upi' });
    expect(html).toContain('PAID');
    expect(html).toContain('Paid via UPI');
  });

  it('does not name a tender on an unpaid bill', () => {
    const html = paymentBlockHtml({ payment: { status: 'pending' }, paymentMethod: 'cash' });
    expect(html).not.toContain('Paid via');
  });

  it('kiosk cash order that is unpaid → PAY AT COUNTER', () => {
    const html = paymentBlockHtml({ intake: 'kiosk', paymentMethod: 'cash', payment: { status: 'pending' } });
    expect(html).toContain('PAY AT COUNTER');
    expect(html).toContain('UNPAID');
  });

  it('self-order QR with no tender chosen yet → PAY AT COUNTER', () => {
    const html = paymentBlockHtml({ intake: 'self_qr', payment: { status: 'pending' } });
    expect(html).toContain('PAY AT COUNTER');
  });

  it('once settled, the kiosk order stops saying PAY AT COUNTER', () => {
    const html = paymentBlockHtml({ intake: 'kiosk', paymentMethod: 'cash', payment: { status: 'paid' } });
    expect(html).not.toContain('PAY AT COUNTER');
    expect(html).toContain('PAID');
  });

  it('a staff-punched (pos) order never says PAY AT COUNTER', () => {
    const html = paymentBlockHtml({ intake: 'pos', paymentMethod: 'cash', payment: { status: 'pending' } });
    expect(html).not.toContain('PAY AT COUNTER');
    expect(html).toContain('UNPAID');
  });

  it('a self-order paid online does not say PAY AT COUNTER', () => {
    const html = paymentBlockHtml({ intake: 'self_qr', paymentMethod: 'online', payment: { status: 'pending' } });
    expect(html).not.toContain('PAY AT COUNTER');
  });

  it('falls back to payment.method when paymentMethod is absent', () => {
    const html = paymentBlockHtml({ payment: { status: 'paid', method: 'phonepe' } });
    expect(html).toContain('Paid via PhonePe');
  });

  it('tolerates a missing order', () => {
    expect(paymentBlockHtml(undefined)).toContain('UNPAID');
  });
});
