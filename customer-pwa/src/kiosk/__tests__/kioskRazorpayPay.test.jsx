/**
 * Vitest: kiosk "Pay now" with Razorpay (2026-10-12).
 *
 * The kiosk opens the Razorpay payment window itself (UPI QR first on the tablet),
 * verifies the payment on success, and when the customer gives up it asks the server
 * to resolve the order: pay-at-counter in "both" mode, cancelled in "Pay now" only
 * mode. Before this the tablet showed a grey box with `razorpay:order_xxx` and a
 * given-up order sat unpaid outside the kitchen until a cron cancelled it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let kioskConfig;

const item = { _id: 'item-1', name: 'Dosa', category: 'Mains', price: 170, isVeg: true };

vi.mock('../useKioskConfig.js', () => ({
  useKioskConfig: vi.fn(() => ({ config: kioskConfig, loading: false, error: null })),
}));

vi.mock('../useKioskMenu.js', () => ({
  useKioskMenu: vi.fn(() => ({
    categories: ['Mains'],
    itemsByCategory: { Mains: [item] },
    loading: false,
    error: null,
  })),
}));

const idleCalls = [];
vi.mock('../useIdleReset.js', () => ({
  useIdleReset: (opts) => { idleCalls.push(opts); },
}));

const openCheckoutMock = vi.fn();
const closeCheckoutMock = vi.fn();
vi.mock('../../hooks/usePaymentGateway.js', () => ({
  usePaymentGateway: () => ({ openCheckout: openCheckoutMock, closeCheckout: closeCheckoutMock, loading: false }),
}));

const placeOrderMock = vi.fn();
const getPaymentConfigMock = vi.fn();
const createPaymentOrderMock = vi.fn();
const confirmPaymentStatusMock = vi.fn();
const verifyPaymentMock = vi.fn();
const abandonSelfPayMock = vi.fn();

vi.mock('../../api.js', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: { tableToken: 'COUNTER-TOK' } }) },
  placeOrder: (...a) => placeOrderMock(...a),
  getPaymentConfig: (...a) => getPaymentConfigMock(...a),
  createPaymentOrder: (...a) => createPaymentOrderMock(...a),
  confirmPaymentStatus: (...a) => confirmPaymentStatusMock(...a),
  verifyPayment: (...a) => verifyPaymentMock(...a),
  abandonSelfPay: (...a) => abandonSelfPayMock(...a),
  getOrderStatus: vi.fn(),
  getBestsellers: () => Promise.resolve([]),
  getCustomerSuggestions: () => Promise.resolve([]),
  getUpsellCheckoutSuggestions: () => Promise.resolve([]),
  trackUpsell: () => {},
  recordMarketingScan: () => Promise.resolve({}),
  attachOrderContact: () => Promise.resolve({}),
}));

import KioskApp from '../KioskApp.jsx';

function renderKiosk(mode = 'tablet') {
  return render(
    <MemoryRouter initialEntries={['/r/RID/kiosk']}>
      <Routes>
        <Route path="/r/:restaurantId/kiosk" element={<KioskApp mode={mode} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function driveToPayment(mode = 'tablet') {
  renderKiosk(mode);
  if (mode === 'tablet') fireEvent.click(await screen.findByTestId('kiosk-attract'));
  fireEvent.click(await screen.findByTestId('order-type-dine-in'));
  fireEvent.click(await screen.findByTestId('kiosk-item-action-item-1'));
  const add = screen.queryByTestId('kiosk-item-sheet-add');
  if (add) fireEvent.click(add);
  fireEvent.click(await screen.findByTestId('kiosk-cart-bar'));
  fireEvent.click(await screen.findByTestId('kiosk-cart-checkout'));
  fireEvent.click(await screen.findByTestId('kiosk-details-submit'));
}

/** The options the kiosk passed to the Razorpay checkout on its Nth open (0-based). */
const checkoutOpts = (n = 0) => openCheckoutMock.mock.calls[n][0];

describe('KioskApp — Razorpay "Pay now"', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    idleCalls.length = 0;
    kioskConfig = {
      enabled: true,
      paymentMode: 'self',
      orderTypes: { dineIn: true, takeaway: true },
      askName: false,
      askPhone: false,
      autoResetSeconds: 15,
      restaurant: { name: 'Benne Podi' },
    };
    getPaymentConfigMock.mockResolvedValue({ onlinePaymentsEnabled: true, gateway: 'razorpay', gatewayPublicKey: 'rzp_live_K' });
    placeOrderMock.mockResolvedValue({ _id: 'ord-1', orderNumber: 'ORD-0966', tokenNumber: 42, total: 170, status: 'payment_pending' });
    createPaymentOrderMock.mockResolvedValue({ gatewayOrderId: 'order_RZ1', amount: 17000, currency: 'INR', gatewayPublicKey: 'rzp_live_K', gateway: 'razorpay', clientToken: 'tok-1' });
    confirmPaymentStatusMock.mockResolvedValue({ status: 'pending' });
  });

  it('opens the Razorpay window on the tablet for the exact order, UPI QR first', async () => {
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalledTimes(1));
    expect(placeOrderMock.mock.calls[0][0].paymentMethod).toBe('razorpay');
    const o = checkoutOpts();
    expect(o.gateway).toBe('razorpay');
    expect(o.gatewayOrderId).toBe('order_RZ1');
    expect(o.gatewayPublicKey).toBe('rzp_live_K');
    expect(o.amount).toBe(17000);
    expect(JSON.stringify(o.checkoutConfig)).toContain('"qr"');
    expect(screen.getByTestId('kiosk-checkout-waiting')).toBeInTheDocument();
    // No placeholder "razorpay:order_xxx" box any more.
    expect(screen.queryByTestId('kiosk-self-pay-qr-image')).toBeNull();
  });

  it('the idle reset is off while the payment window is open (touches inside it never reach the page)', async () => {
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    expect(idleCalls.at(-1).enabled).toBe(false);
  });

  it('a successful payment is verified on the server and shows a PAID token', async () => {
    verifyPaymentMock.mockResolvedValue({ success: true, paymentStatus: 'paid' });
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => {
      checkoutOpts().onSuccess({ gatewayOrderId: 'order_RZ1', gatewayPaymentId: 'pay_1', gatewaySignature: 'sig' });
    });
    expect(verifyPaymentMock).toHaveBeenCalledWith('RID', {
      orderId: 'ord-1', gatewayOrderId: 'order_RZ1', gatewayPaymentId: 'pay_1', gatewaySignature: 'sig',
    });
    const token = await screen.findByTestId('kiosk-token-screen');
    expect(token).toHaveTextContent('42');
    expect(screen.getByTestId('kiosk-token-paid')).toBeInTheDocument();
  });

  it('a payment the poll finds (webhook beat the window) closes the window and shows the paid token', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      confirmPaymentStatusMock.mockResolvedValue({ status: 'paid' });
      await driveToPayment();
      await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
      await act(async () => { vi.advanceTimersByTime(3500); });
      await screen.findByTestId('kiosk-token-screen');
      expect(closeCheckoutMock).toHaveBeenCalled();
      expect(screen.getByTestId('kiosk-token-paid')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Pay now" only: closing the window offers Try again or Cancel order; cancel resolves it on the server', async () => {
    abandonSelfPayMock.mockResolvedValue({ status: 'cancelled' });
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    expect(screen.getByTestId('kiosk-pay-retry')).toBeInTheDocument();
    const giveUp = screen.getByTestId('kiosk-pay-give-up');
    expect(giveUp).toHaveTextContent(/cancel order/i);
    fireEvent.click(giveUp);
    await waitFor(() => expect(abandonSelfPayMock).toHaveBeenCalledWith('RID', 'ord-1', 'cancel', 'tok-1'));
    expect(await screen.findByTestId('kiosk-pay-cancelled')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-token-screen')).toBeNull();
  });

  it('after a cancel, Back to cart still has the items so the customer can try again', async () => {
    abandonSelfPayMock.mockResolvedValue({ status: 'cancelled' });
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    fireEvent.click(await screen.findByTestId('kiosk-pay-cancelled-back'));
    expect(await screen.findByTestId('kiosk-cart-checkout')).toBeInTheDocument();
  });

  it('Try again re-opens the window on the same Razorpay order (no second order placed)', async () => {
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalledTimes(1));
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-retry'));
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalledTimes(2));
    expect(checkoutOpts(1).gatewayOrderId).toBe('order_RZ1');
    expect(placeOrderMock).toHaveBeenCalledTimes(1);
  });

  it('"Both" mode: giving up sends the order to the counter and shows an unpaid token', async () => {
    kioskConfig.paymentMode = 'both';
    abandonSelfPayMock.mockResolvedValue({ status: 'counter' });
    await driveToPayment();
    fireEvent.click(await screen.findByTestId('kiosk-payment-self'));
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    const giveUp = screen.getByTestId('kiosk-pay-give-up');
    expect(giveUp).toHaveTextContent(/pay at counter/i);
    fireEvent.click(giveUp);
    await waitFor(() => expect(abandonSelfPayMock).toHaveBeenCalledWith('RID', 'ord-1', 'counter', 'tok-1'));
    await screen.findByTestId('kiosk-token-screen');
    expect(screen.queryByTestId('kiosk-token-paid')).toBeNull();
  });

  it('giving up when the payment actually went through shows the PAID token', async () => {
    abandonSelfPayMock.mockResolvedValue({ status: 'paid' });
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    await screen.findByTestId('kiosk-token-screen');
    expect(screen.getByTestId('kiosk-token-paid')).toBeInTheDocument();
  });

  it('nobody answers the Try again screen: it gives up on its own after the countdown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      abandonSelfPayMock.mockResolvedValue({ status: 'cancelled' });
      await driveToPayment();
      await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
      await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
      await act(async () => { vi.advanceTimersByTime(61_000); });
      await waitFor(() => expect(abandonSelfPayMock).toHaveBeenCalledWith('RID', 'ord-1', 'cancel', 'tok-1'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a give-up the server cannot record keeps the customer on the screen with a retry, not a fake token', async () => {
    abandonSelfPayMock.mockRejectedValue(new Error('offline'));
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    expect(await screen.findByTestId('kiosk-pay-error')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-token-screen')).toBeNull();
  });

  it('the error screen never offers a second payment (the server may already have resolved the order)', async () => {
    abandonSelfPayMock.mockRejectedValue(new Error('timeout'));
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    await screen.findByTestId('kiosk-pay-error');
    expect(screen.queryByTestId('kiosk-pay-error-pay')).toBeNull();
    expect(screen.queryByTestId('kiosk-pay-retry')).toBeNull();
  });

  const conflict = (data) => Object.assign(new Error('409'), { response: { status: 409, data } });

  it('give-up answered 409 "already cancelled" (an earlier answer was lost) shows the cancelled screen', async () => {
    abandonSelfPayMock.mockRejectedValue(conflict({ orderStatus: 'cancelled' }));
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    expect(await screen.findByTestId('kiosk-pay-cancelled')).toBeInTheDocument();
  });

  it('give-up answered 409 "already sent to the kitchen" shows the unpaid token', async () => {
    kioskConfig.paymentMode = 'both';
    abandonSelfPayMock.mockRejectedValue(conflict({ orderStatus: 'received' }));
    await driveToPayment();
    fireEvent.click(await screen.findByTestId('kiosk-payment-self'));
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    await screen.findByTestId('kiosk-token-screen');
    expect(screen.getByTestId('kiosk-token-unpaid')).toBeInTheDocument();
  });

  it('money taken that the server could not match sends the customer to the counter, no token', async () => {
    abandonSelfPayMock.mockRejectedValue(conflict({ paymentReceived: true }));
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => { checkoutOpts().onFailure('Payment cancelled'); });
    fireEvent.click(screen.getByTestId('kiosk-pay-give-up'));
    expect(await screen.findByTestId('kiosk-pay-staff')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-token-screen')).toBeNull();
  });

  it('a payment verified on an order that was already cancelled shows "show this at the counter", not a paid token', async () => {
    verifyPaymentMock.mockRejectedValue(conflict({ orderStatus: 'cancelled', paymentStatus: 'paid' }));
    await driveToPayment();
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    await act(async () => {
      await checkoutOpts().onSuccess({ gatewayOrderId: 'order_RZ1', gatewayPaymentId: 'pay_1', gatewaySignature: 'sig' });
    });
    expect(await screen.findByTestId('kiosk-pay-staff')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-token-screen')).toBeNull();
  });

  it('phone kiosk follows the counter-QR payment setting, not the tablet one', async () => {
    kioskConfig.paymentMode = 'counter';
    kioskConfig.selfOrderPaymentMode = 'online';
    await driveToPayment('phone');
    await waitFor(() => expect(openCheckoutMock).toHaveBeenCalled());
    // A phone gets the normal Razorpay window (its own UPI apps), not the tablet QR layout.
    expect(checkoutOpts().checkoutConfig).toBeUndefined();
  });

  it('PhonePe QR (tablet): giving up resolves the order on the server instead of leaving it stuck', async () => {
    getPaymentConfigMock.mockResolvedValue({ onlinePaymentsEnabled: true, gateway: 'phonepe' });
    createPaymentOrderMock.mockResolvedValue({ gatewayOrderId: 'order_ORD-0966', redirectUrl: 'https://mercury/pay', qrDataUrl: 'data:image/png;base64,AAA', clientToken: 'tok-2' });
    abandonSelfPayMock.mockResolvedValue({ status: 'cancelled' });
    await driveToPayment();
    fireEvent.click(await screen.findByTestId('kiosk-self-pay-fallback'));
    await waitFor(() => expect(abandonSelfPayMock).toHaveBeenCalledWith('RID', 'ord-1', 'cancel', 'tok-2'));
    expect(await screen.findByTestId('kiosk-pay-cancelled')).toBeInTheDocument();
    expect(openCheckoutMock).not.toHaveBeenCalled();
  });
});
