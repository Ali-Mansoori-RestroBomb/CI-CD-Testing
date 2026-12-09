/**
 * Vitest: PaymentScreen + SelfPayQr + TokenScreen — kiosk payment/token flow.
 * - PaymentScreen: 'counter'/'self' auto-invoke their callback with no
 *   chooser rendered; 'both' renders a chooser and routes clicks correctly.
 * - SelfPayQr: `isPaid` flipping true calls onPaid; countdown reaching 0
 *   calls onFallback; the cancel control also calls onFallback.
 * - TokenScreen: countdown calls onReset exactly once; "Order more" calls
 *   onOrderMore; paid/unpaid states render without emoji.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import PaymentScreen from '../screens/PaymentScreen.jsx';
import SelfPayQr from '../screens/SelfPayQr.jsx';
import TokenScreen from '../screens/TokenScreen.jsx';

describe('PaymentScreen', () => {
  it('auto-invokes onCounter for paymentMode "counter" with no chooser', () => {
    const onCounter = vi.fn();
    const onSelfPay = vi.fn();
    render(
      <PaymentScreen paymentMode="counter" total={318} onCounter={onCounter} onSelfPay={onSelfPay} />
    );

    expect(onCounter).toHaveBeenCalledTimes(1);
    expect(onSelfPay).not.toHaveBeenCalled();
    expect(screen.queryByTestId('kiosk-payment-self')).toBeNull();
    expect(screen.queryByTestId('kiosk-payment-counter')).toBeNull();
  });

  it('auto-invokes onSelfPay for paymentMode "self" with no chooser', () => {
    const onCounter = vi.fn();
    const onSelfPay = vi.fn();
    render(
      <PaymentScreen paymentMode="self" total={318} onCounter={onCounter} onSelfPay={onSelfPay} />
    );

    expect(onSelfPay).toHaveBeenCalledTimes(1);
    expect(onCounter).not.toHaveBeenCalled();
    expect(screen.queryByTestId('kiosk-payment-self')).toBeNull();
    expect(screen.queryByTestId('kiosk-payment-counter')).toBeNull();
  });

  it('renders a chooser for paymentMode "both" and routes clicks', () => {
    const onCounter = vi.fn();
    const onSelfPay = vi.fn();
    render(
      <PaymentScreen paymentMode="both" total={318} onCounter={onCounter} onSelfPay={onSelfPay} />
    );

    expect(onCounter).not.toHaveBeenCalled();
    expect(onSelfPay).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('kiosk-payment-self'));
    expect(onSelfPay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('kiosk-payment-counter'));
    expect(onCounter).toHaveBeenCalledTimes(1);
  });
});

describe('SelfPayQr', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the QR value and amount', () => {
    render(
      <SelfPayQr
        qrValue="upi://pay?pa=test"
        amount={318}
        timeoutSeconds={300}
        isPaid={false}
        onPaid={vi.fn()}
        onFallback={vi.fn()}
      />
    );

    expect(screen.getByText('Scan to pay ₹318')).toBeInTheDocument();
    expect(screen.getByTestId('kiosk-self-pay-qr-image')).toHaveTextContent('upi://pay?pa=test');
  });

  it('calls onPaid when isPaid flips to true', () => {
    const onPaid = vi.fn();
    const { rerender } = render(
      <SelfPayQr
        qrValue="upi://pay"
        amount={318}
        timeoutSeconds={300}
        isPaid={false}
        onPaid={onPaid}
        onFallback={vi.fn()}
      />
    );
    expect(onPaid).not.toHaveBeenCalled();

    rerender(
      <SelfPayQr
        qrValue="upi://pay"
        amount={318}
        timeoutSeconds={300}
        isPaid
        onPaid={onPaid}
        onFallback={vi.fn()}
      />
    );
    expect(onPaid).toHaveBeenCalledTimes(1);
  });

  it('calls onFallback once the countdown reaches 0', () => {
    const onFallback = vi.fn();
    render(
      <SelfPayQr
        qrValue="upi://pay"
        amount={318}
        timeoutSeconds={3}
        isPaid={false}
        onPaid={vi.fn()}
        onFallback={onFallback}
      />
    );

    expect(onFallback).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(onFallback).toHaveBeenCalledTimes(1);

    // no double-fire once settled
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it('calls onFallback when the cancel control is clicked', () => {
    const onFallback = vi.fn();
    render(
      <SelfPayQr
        qrValue="upi://pay"
        amount={318}
        timeoutSeconds={300}
        isPaid={false}
        onPaid={vi.fn()}
        onFallback={onFallback}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-self-pay-fallback'));
    expect(onFallback).toHaveBeenCalledTimes(1);
  });
});

describe('TokenScreen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the token and paid state (no emoji, inline SVG check)', () => {
    render(
      <TokenScreen
        token="A12"
        paid
        amount={318}
        autoResetSeconds={15}
        onReset={vi.fn()}
        onOrderMore={vi.fn()}
      />
    );

    expect(screen.getByTestId('kiosk-token-number')).toHaveTextContent('A12');
    const paidBadge = screen.getByTestId('kiosk-token-paid');
    expect(paidBadge).toHaveTextContent('Paid');
    expect(paidBadge.querySelector('svg')).toBeTruthy();
    expect(paidBadge.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}✅✔✓]/u);
  });

  it('shows the pay-at-counter amount when unpaid', () => {
    render(
      <TokenScreen
        token="A12"
        paid={false}
        amount={318}
        autoResetSeconds={15}
        onReset={vi.fn()}
        onOrderMore={vi.fn()}
      />
    );

    expect(screen.getByTestId('kiosk-token-unpaid')).toHaveTextContent('Pay ₹318 at counter');
  });

  it('calls onReset exactly once after the countdown elapses', () => {
    const onReset = vi.fn();
    render(
      <TokenScreen
        token="A12"
        paid
        amount={318}
        autoResetSeconds={15}
        onReset={onReset}
        onOrderMore={vi.fn()}
      />
    );

    expect(onReset).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(onReset).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('calls onOrderMore when "Order more" is clicked', () => {
    const onOrderMore = vi.fn();
    render(
      <TokenScreen
        token="A12"
        paid
        amount={318}
        autoResetSeconds={15}
        onReset={vi.fn()}
        onOrderMore={onOrderMore}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-token-order-more'));
    expect(onOrderMore).toHaveBeenCalledTimes(1);
  });

  it('calls onReset when "Done" is clicked', () => {
    const onReset = vi.fn();
    render(
      <TokenScreen
        token="A12"
        paid
        amount={318}
        autoResetSeconds={15}
        onReset={onReset}
        onOrderMore={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-token-done'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
