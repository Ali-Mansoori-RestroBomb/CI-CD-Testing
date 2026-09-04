// Applying a discount to a dine-in table during an outage.
//
// Online the staffer POSTs /tables/:id/discount, which writes it to the SESSION before
// the settle is sent. The hub serves reads and the op-log — not session writes — so that
// call cannot land offline, and it failed outright with "Failed to apply discount".
//
// Offline the discount is held locally, the total on screen is recomputed with the
// CLOUD'S OWN computeSessionBill, and it travels in the bill_done op so markBillDone
// applies it at replay. Same field, same function, so the customer is charged the same
// either way.
//
// The recomputed figure below is hand-computed from the documented arithmetic, not read
// back from the implementation: 260 raw, 10% = 26, so 234 with GST at 0.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const isHubOriginMock = vi.hoisted(() => vi.fn(() => false));

vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="upi-qr" {...p} /> }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
vi.mock('../../../../services/hubOrigin.js', () => ({
  isHubOrigin: (...a) => isHubOriginMock(...a),
  apiBaseUrl: () => '/api/v1',
}));

import axios from '../../../../api/axiosInstance.js';
import SettleSheet from '../SettleSheet.jsx';

const bill = {
  tableId: 'tbl1',
  tableNumber: 3,
  sessionId: 'sess1',
  customerName: 'Ravi',
  customerPhone: '9876543210',
  grandTotal: 260,
  billBreakdown: {
    rawSubtotal: 260, manualDiscountAmount: 0, chargesTotal: 0,
    roundOff: 0, grandTotal: 260, charges: [],
  },
  orders: [{
    _id: 'o1', orderNumber: 'ORD-0001', status: 'served', subtotal: 260, total: 260,
    items: [
      { name: 'Cold Coffee', quantity: 1, price: 120 },
      { name: 'Lemonade', quantity: 2, price: 70 },
    ],
    charges: [],
  }],
};

const props = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  bill,
  discounts: [{ name: '10% off', type: 'percent', value: 10 }],
  charges: [],
  upiId: 'owner@upi',
  onSettled: vi.fn(),
  onClose: vi.fn(),
};

/**
 * The plain "Settle" button — the sheet also has "Settle & print bill" and an e-bill
 * one, so a /settle/i role match is ambiguous. Matched on its own text rather than an
 * accessible name that also folds in the title attribute.
 */
const settleButton = () => {
  const b = screen.getAllByRole('button').find((x) => /^settle$/i.test(x.textContent.trim()));
  if (!b) {
    throw new Error('no plain Settle button: ' + screen.getAllByRole('button').map((x) => x.textContent.trim()).join(' | '));
  }
  return b;
};

/** Open the preset picker and pick the 10% preset, the way a captain does. */
const applyTheDiscount = async () => {
  fireEvent.click(screen.getByRole('button', { name: /discount/i }));
  fireEvent.click(await screen.findByText(/10% off/i));
  await waitFor(() => expect(screen.queryByText(/Failed to apply discount/)).not.toBeInTheDocument());
};

/** A preset with a ceiling — "10% off, up to ₹20". */
const capped = { name: '10% up to 20', type: 'percent', value: 10, maxAmount: 20 };

const applyCappedDiscount = async () => {
  fireEvent.click(screen.getByRole('button', { name: /discount/i }));
  fireEvent.click(await screen.findByText(/10% up to 20/i));
  await waitFor(() => expect(screen.queryByText(/Failed to apply discount/)).not.toBeInTheDocument());
};

beforeEach(() => {
  vi.clearAllMocks();
  isHubOriginMock.mockReturnValue(false);
  axios.post.mockResolvedValue({ data: { ok: true, manualDiscount: {} } });
  axios.get.mockResolvedValue({ data: bill });
});

describe('settling a dine-in table offline — the discount', () => {
  it('does not call the session endpoint the hub cannot serve', async () => {
    isHubOriginMock.mockReturnValue(true);
    render(<SettleSheet {...props} />);

    await applyTheDiscount();

    const discountPosts = axios.post.mock.calls.filter(([url]) => String(url).includes('/discount'));
    expect(discountPosts).toHaveLength(0);
  });

  it('still uses the session endpoint when online — unchanged behaviour', async () => {
    isHubOriginMock.mockReturnValue(false);
    render(<SettleSheet {...props} />);

    await applyTheDiscount();

    await waitFor(() => {
      const discountPosts = axios.post.mock.calls.filter(([url]) => String(url).includes('/discount'));
      expect(discountPosts).toHaveLength(1);
    });
  });

  it('shows the DISCOUNTED total, so the captain collects the right amount', async () => {
    // The failure this prevents: apply a discount, watch the total not move, take the
    // full amount from the customer.
    isHubOriginMock.mockReturnValue(true);
    render(<SettleSheet {...props} />);

    await applyTheDiscount();

    // 260 raw − 10% (26) = 234, GST 0 in this fixture.
    await waitFor(() => expect(screen.getAllByText(/234/).length).toBeGreaterThan(0));
  });

  it('sends the discount with the settle so the cloud applies it at replay', async () => {
    isHubOriginMock.mockReturnValue(true);
    render(<SettleSheet {...props} />);
    await applyTheDiscount();

    fireEvent.click(settleButton());

    await waitFor(() => {
      const settle = axios.post.mock.calls.find(([url]) => String(url).includes('/bill-done'));
      expect(settle, 'the settle must be sent').toBeTruthy();
      expect(settle[1].manualDiscount).toMatchObject({ type: 'percent', value: 10 });
    });
  });

  it('caps a "10% up to 20" preset on screen — the captain sees what will be billed', async () => {
    // A capped preset is where the two sides most easily disagree: the cap lives on the
    // preset, and every hop that drops it bills double. 260 raw, 10% = 26, capped at 20,
    // so 240 — hand-computed, not read back.
    isHubOriginMock.mockReturnValue(true);
    render(<SettleSheet {...props} discounts={[capped]} />);

    await applyCappedDiscount();

    await waitFor(() => expect(screen.getAllByText(/240/).length).toBeGreaterThan(0));
  });

  it('sends maxAmount with the settle, so the cloud caps it the same way at replay', async () => {
    // Without this the server has nothing to cap with and the replayed bill gives away
    // 26 where the till showed 20.
    isHubOriginMock.mockReturnValue(true);
    render(<SettleSheet {...props} discounts={[capped]} />);
    await applyCappedDiscount();

    fireEvent.click(settleButton());

    await waitFor(() => {
      const settle = axios.post.mock.calls.find(([url]) => String(url).includes('/bill-done'));
      expect(settle, 'the settle must be sent').toBeTruthy();
      expect(settle[1].manualDiscount).toMatchObject({ type: 'percent', value: 10, maxAmount: 20 });
    });
  });

  it('does NOT resend the discount when online — the session already holds it', async () => {
    // Two sources of truth for one discount is how a bill gets discounted twice.
    isHubOriginMock.mockReturnValue(false);
    render(<SettleSheet {...props} />);
    await applyTheDiscount();

    fireEvent.click(settleButton());

    await waitFor(() => {
      const settle = axios.post.mock.calls.find(([url]) => String(url).includes('/bill-done'));
      expect(settle).toBeTruthy();
      expect(settle[1].manualDiscount).toBeUndefined();
    });
  });
});
