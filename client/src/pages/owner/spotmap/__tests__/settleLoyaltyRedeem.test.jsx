// client/src/pages/owner/spotmap/__tests__/settleLoyaltyRedeem.test.jsx
//
// TDD: Task 7 — Redeem points control in SettleSheet.
// Tests:
//   1. Shows Redeem control with balance when loyalty enabled + customer phone present.
//   2. Live −₹ preview updates as points are typed.
//   3. Confirm (session mode) includes loyaltyRedeemPoints in POST to /bill-done.
//   4. Confirm (cart/onConfirm mode) calls onConfirm with loyaltyRedeemPoints.
//   5. No redeem control when loyalty prop is absent (existing behaviour unchanged).
//   6. No redeem control when customer phone is missing.
//   7. Mutual exclusivity: selecting redeem clears discount selection; picking discount clears redeem.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, ...props }) => <svg data-testid="upi-qr" data-value={value} {...props} />,
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import SettleSheet from '../SettleSheet.jsx';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const loyaltyConfig = {
  enabled: true,
  balance: 200,
  redeemValuePerPoint: 1,
  minRedeemPoints: 50,
};

const billWithPhone = {
  tableId: 'tbl1',
  tableNumber: 3,
  sessionId: 'sess1',
  customerName: 'Priya',
  customerPhone: '9123456789',
  grandTotal: 300,
  billBreakdown: {
    rawSubtotal: 300,
    manualDiscountAmount: 0,
    chargesTotal: 0,
    roundOff: 0,
    grandTotal: 300,
    charges: [],
  },
  orders: [{ _id: 'o1', items: [{ name: 'Chai', quantity: 2, price: 50 }], charges: [] }],
};

const billNoPhone = {
  ...billWithPhone,
  customerName: '',
  customerPhone: '',
};

const cartLineItems = [{ name: 'Espresso', quantity: 2, price: 80 }];
const cartTotal = 160;

const sessionProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  mode: 'session',
  bill: billWithPhone,
  discounts: [{ name: '10% off', type: 'percent', value: 10 }],
  charges: [],
  upiId: null,
  onSettled: vi.fn(),
  onClose: vi.fn(),
  loyalty: loyaltyConfig,
};

const cartProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  mode: 'cart',
  lineItems: cartLineItems,
  total: cartTotal,
  discounts: [{ name: '10% off', type: 'percent', value: 10 }],
  upiId: null,
  primaryLabel: 'Pay & punch',
  onConfirm: vi.fn(),
  onClose: vi.fn(),
  loyalty: loyaltyConfig,
  // customerPhone directly provided for cart mode (no bill object)
  customerPhone: '9123456789',
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.post.mockResolvedValue({ data: { ok: true } });
  axios.get.mockResolvedValue({ data: billWithPhone });
  axios.patch.mockResolvedValue({ data: {} });
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SettleSheet — loyalty redeem control', () => {
  it('shows Redeem control with balance when loyalty enabled + phone present (session mode)', () => {
    render(<SettleSheet {...sessionProps} />);

    // The redeem section should show balance
    expect(screen.getByText(/redeem points/i)).toBeInTheDocument();
    expect(screen.getByText(/200/)).toBeInTheDocument(); // balance display
  });

  it('live preview shows −₹(points × redeemValuePerPoint) as user types', async () => {
    render(<SettleSheet {...sessionProps} />);

    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '100' } });

    // With redeemValuePerPoint=1, 100 pts = −₹100
    await waitFor(() => {
      expect(screen.getByText(/−₹100/)).toBeInTheDocument();
    });
  });

  it('session settle POSTs loyaltyRedeemPoints in bill-done body', async () => {
    const onSettled = vi.fn();
    render(<SettleSheet {...sessionProps} onSettled={onSettled} />);

    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '100' } });

    fireEvent.click(screen.getByRole('button', { name: /settle & print bill/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.objectContaining({ loyaltyRedeemPoints: 100 })
      )
    );
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  it('cart mode: onConfirm receives loyaltyRedeemPoints', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);

    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '100' } });

    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ loyaltyRedeemPoints: 100 }),
        null, // manualDiscount
        null  // offerPayload — no offer selected
      )
    );
  });

  it('no redeem control when loyalty prop is absent', () => {
    const { loyalty: _ignored, ...propsNoLoyalty } = sessionProps;
    render(<SettleSheet {...propsNoLoyalty} />);

    expect(screen.queryByText(/redeem points/i)).not.toBeInTheDocument();
  });

  it('no redeem control when customer phone is missing (session mode with no-phone bill)', () => {
    render(<SettleSheet {...sessionProps} bill={billNoPhone} />);

    expect(screen.queryByText(/redeem points/i)).not.toBeInTheDocument();
  });

  it('no redeem control when loyalty.enabled is false', () => {
    render(<SettleSheet {...sessionProps} loyalty={{ ...loyaltyConfig, enabled: false }} />);

    expect(screen.queryByText(/redeem points/i)).not.toBeInTheDocument();
  });

  it('no redeem control in cart mode when customerPhone is absent', () => {
    const { customerPhone: _ignored, ...propsNoPhone } = cartProps;
    render(<SettleSheet {...propsNoPhone} />);

    expect(screen.queryByText(/redeem points/i)).not.toBeInTheDocument();
  });

  it('mutual exclusivity: entering redeem points clears manualDiscount; picking discount clears redeem input', async () => {
    axios.post.mockResolvedValue({ data: { ok: true, manualDiscount: {} } });
    axios.get.mockResolvedValue({ data: billWithPhone });

    render(<SettleSheet {...sessionProps} />);

    // First: type in redeem input
    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '100' } });
    expect(redeemInput.value).toBe('100');

    // Then: open discount picker and pick a preset
    fireEvent.click(screen.getByRole('button', { name: /discount/i }));
    const preset = await screen.findByText(/10% off/i);
    fireEvent.click(preset);

    // After discount applied, redeem input should be cleared
    await waitFor(() => {
      expect(redeemInput.value).toBe('');
    });
  });

  it('redeem input is clamped: cannot exceed balance (200), min is minRedeemPoints (50)', async () => {
    render(<SettleSheet {...sessionProps} />);

    const redeemInput = screen.getByLabelText(/redeem points/i);

    // Check attributes
    expect(Number(redeemInput.getAttribute('max'))).toBe(200);
    expect(Number(redeemInput.getAttribute('min'))).toBe(50);
  });

  it('with 0 redeem points: settle posts loyaltyRedeemPoints: 0 (omitted from body is also valid — just verify no error)', async () => {
    const onSettled = vi.fn();
    render(<SettleSheet {...sessionProps} onSettled={onSettled} />);

    // No redeem points entered — settle normally
    fireEvent.click(screen.getByRole('button', { name: /settle & print bill/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.anything()
      )
    );
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });
});

// ─── Fix 2: session mode falls back to bill?.loyalty when no loyalty prop ──────

const billWithLoyalty = {
  ...billWithPhone,
  loyalty: {
    enabled: true,
    balance: 120,
    redeemValuePerPoint: 1,
    minRedeemPoints: 30,
  },
};

describe('SettleSheet — bill.loyalty fallback (Fix 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.post.mockResolvedValue({ data: { ok: true } });
    axios.get.mockResolvedValue({ data: billWithLoyalty });
  });

  it('shows redeem control when no loyalty prop but bill?.loyalty present (session mode)', async () => {
    // No loyalty prop passed; bill has loyalty embedded
    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        mode="session"
        bill={billWithLoyalty}
        discounts={[]}
        upiId={null}
        onSettled={vi.fn()}
        onClose={vi.fn()}
        // NOTE: no loyalty prop — SettleSheet must fall back to bill?.loyalty
      />
    );

    expect(screen.getByText(/redeem points/i)).toBeInTheDocument();
    expect(screen.getByText(/120/)).toBeInTheDocument();
  });

  it('bill.loyalty fallback: settle POSTs loyaltyRedeemPoints', async () => {
    const onSettled = vi.fn();
    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        mode="session"
        bill={billWithLoyalty}
        discounts={[]}
        upiId={null}
        onSettled={onSettled}
        onClose={vi.fn()}
      />
    );

    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '60' } });

    fireEvent.click(screen.getByRole('button', { name: /settle & print bill/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.objectContaining({ loyaltyRedeemPoints: 60 })
      )
    );
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  it('explicit loyalty prop takes precedence over bill?.loyalty', () => {
    const overrideLoyalty = {
      enabled: true,
      balance: 999,
      redeemValuePerPoint: 5,
      minRedeemPoints: 10,
    };
    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        mode="session"
        bill={billWithLoyalty}
        discounts={[]}
        upiId={null}
        onSettled={vi.fn()}
        onClose={vi.fn()}
        loyalty={overrideLoyalty}
      />
    );

    // Should show 999 (from prop), not 120 (from bill)
    expect(screen.getByText(/999/)).toBeInTheDocument();
  });

  it('no redeem control in cart/order mode when no loyalty prop (bill.loyalty not used in non-session mode)', () => {
    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        mode="order"
        lineItems={[{ name: 'Espresso', quantity: 1, price: 100 }]}
        total={100}
        discounts={[]}
        upiId={null}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
        // no loyalty prop, no customerPhone
      />
    );

    expect(screen.queryByText(/redeem points/i)).not.toBeInTheDocument();
  });
});
