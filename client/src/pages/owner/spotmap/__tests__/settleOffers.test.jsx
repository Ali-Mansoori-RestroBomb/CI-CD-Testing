// client/src/pages/owner/spotmap/__tests__/settleOffers.test.jsx
//
// TDD: Task 5 — OFFERS block in SettleSheet
// Tests:
//   1. Eligible offer chip appears with label and discount preview.
//   2. Selecting offer + confirm calls onConfirm with offerId (NOT manualDiscount).
//   3. Selecting an offer clears / disables manual-discount presets.
//   4. Selecting an offer clears loyalty redeem points.
//   5. Selecting a discount preset clears selectedOfferId.
//   6. Promo-code input is present and can resolve a code-only offer.
//   7. Pre-selection via offerId prop (from OrderScreen).
//   8. Session mode: selected offer submitted via /tables/:id/discount + replaceOffer.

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

const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const singleOffer = [
  {
    _id: 'of1',
    label: '15% off',
    type: 'percentage',
    value: 15,
    isActive: true,
    startAt: pastDate,
    endAt: futureDate,
  },
];

// Cart total: 4 × 100 = 400  → 15% = 60
const cartLineItems = [{ name: 'Espresso', quantity: 4, price: 100 }];
const cartTotal = 400;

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
  offers: singleOffer,
};

const sessionBill = {
  tableId: 'tbl1',
  tableNumber: 3,
  sessionId: 'sess1',
  customerName: 'Ravi',
  customerPhone: '9876543210',
  grandTotal: 400,
  billBreakdown: {
    rawSubtotal: 400,
    manualDiscountAmount: 0,
    chargesTotal: 0,
    roundOff: 0,
    grandTotal: 400,
    charges: [],
  },
  orders: [
    {
      _id: 'o1',
      items: [{ name: 'Espresso', quantity: 4, price: 100 }],
      charges: [],
    },
  ],
};

const sessionProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  mode: 'session',
  bill: sessionBill,
  discounts: [{ name: '10% off', type: 'percent', value: 10 }],
  charges: [],
  upiId: null,
  onSettled: vi.fn(),
  onClose: vi.fn(),
  offers: singleOffer,
};

const loyaltyConfig = {
  enabled: true,
  balance: 200,
  redeemValuePerPoint: 1,
  minRedeemPoints: 10,
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.post.mockResolvedValue({ data: { ok: true, manualDiscount: {} } });
  axios.get.mockResolvedValue({ data: sessionBill });
  axios.patch.mockResolvedValue({ data: {} });
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SettleSheet — OFFERS block (cart mode)', () => {
  it('renders an OFFERS block with eligible offer showing label and discount preview', () => {
    render(<SettleSheet {...cartProps} />);

    // The OFFERS section heading should be present
    expect(screen.getByText(/offers/i)).toBeInTheDocument();

    // Offer chip shows label — "15% off"
    expect(screen.getByText(/15% off/i)).toBeInTheDocument();

    // Discount preview: 15% of 400 = 60 → "−₹60"
    expect(screen.getByText(/−₹60/i)).toBeInTheDocument();
  });

  it('selecting offer + confirm calls onConfirm with offerId, no manualDiscount', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);

    // Click the offer chip (use aria-label for specificity)
    const chip = screen.getByRole('button', { name: /15% off offer/i });
    expect(chip).toBeTruthy();
    fireEvent.click(chip);

    // Click confirm
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'cash' }),
        null, // manualDiscount must be null when offer is selected
        expect.objectContaining({ offerId: 'of1' })
      )
    );
  });

  it('selecting offer prevents manualDiscount from being passed (no discount stacking)', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);

    // Select offer
    fireEvent.click(screen.getByRole('button', { name: /15% off offer/i }));

    // Confirm
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() => {
      const [, discount] = onConfirm.mock.calls[0];
      expect(discount).toBeNull();
    });
  });

  it('selecting an offer disables / visually clears the discount preset controls', () => {
    render(<SettleSheet {...cartProps} />);

    // Select the offer
    fireEvent.click(screen.getByRole('button', { name: /15% off offer/i }));

    // Discount chip button should be disabled when an offer is selected
    const discountBtn = screen.getByRole('button', { name: /discount/i });
    expect(discountBtn).toBeDisabled();
  });

  it('selecting an offer disables the discount preset (mutual exclusivity); deselecting re-enables it', async () => {
    axios.post.mockResolvedValue({ data: { ok: true, manualDiscount: {} } });
    render(<SettleSheet {...cartProps} />);

    // Select the offer first (find the chip button via aria-label)
    const offerChip = screen.getByRole('button', { name: /15% off offer/i });
    fireEvent.click(offerChip);

    // Discount button should now be disabled
    const discountBtn = screen.getByRole('button', { name: /discount/i });
    expect(discountBtn).toBeDisabled();

    // Re-click the offer to deselect it — discount button should re-enable
    fireEvent.click(offerChip);
    expect(discountBtn).not.toBeDisabled();
  });

  it('promo code input and Apply button are present', () => {
    render(<SettleSheet {...cartProps} />);

    // Promo code input
    const promoInput = screen.getByPlaceholderText(/promo code/i);
    expect(promoInput).toBeInTheDocument();

    // Apply button
    expect(screen.getByRole('button', { name: /apply/i })).toBeInTheDocument();
  });

  it('typing a valid promo code and applying selects the corresponding offer', async () => {
    const offersWithCode = [
      {
        _id: 'of2',
        label: 'SAVE10',
        code: 'SAVE10',
        type: 'fixed',
        value: 50,
        isActive: true,
        startAt: pastDate,
        endAt: futureDate,
      },
    ];
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} offers={offersWithCode} />);

    const promoInput = screen.getByPlaceholderText(/promo code/i);
    fireEvent.change(promoInput, { target: { value: 'SAVE10' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));

    // Should now show the offer chip as selected (at least one element with SAVE10)
    await waitFor(() => {
      expect(screen.getAllByText(/SAVE10/i).length).toBeGreaterThanOrEqual(1);
    });

    // Confirm
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.anything(),
        null,
        expect.objectContaining({ offerId: 'of2' })
      )
    );
  });

  it('offer selection clears loyalty redeem points (mutual exclusivity)', () => {
    render(
      <SettleSheet
        {...cartProps}
        loyalty={loyaltyConfig}
        customerPhone="9123456789"
      />
    );

    // Type in redeem points
    const redeemInput = screen.getByLabelText(/redeem points/i);
    fireEvent.change(redeemInput, { target: { value: '50' } });
    expect(redeemInput.value).toBe('50');

    // Now select the offer — redeem points should clear
    fireEvent.click(screen.getByRole('button', { name: /15% off offer/i }));

    expect(redeemInput.value).toBe('');
  });
});

describe('SettleSheet — OFFERS block (session mode)', () => {
  it('session mode: selecting offer and settling sends offerId directly to /bill-done (server-side resolution)', async () => {
    const onSettled = vi.fn();
    render(<SettleSheet {...sessionProps} onSettled={onSettled} />);

    // Select the offer chip
    const chip = screen.getByRole('button', { name: /15% off offer/i });
    fireEvent.click(chip);

    // Settle
    fireEvent.click(screen.getByRole('button', { name: /settle & print bill/i }));

    await waitFor(() => {
      // Should NOT call /manual-discount — offer goes directly to bill-done
      const discountCall = axios.post.mock.calls.find((c) =>
        c[0].includes('/manual-discount')
      );
      expect(discountCall).toBeUndefined();

      // Should call bill-done with offerId in the body
      const billDoneCall = axios.post.mock.calls.find((c) =>
        c[0].includes('/bill-done')
      );
      expect(billDoneCall).toBeTruthy();
      expect(billDoneCall[1]).toMatchObject({ offerId: 'of1' });
    });
  });

  it('session mode: no offers block when offers prop is empty', () => {
    render(<SettleSheet {...sessionProps} offers={[]} />);
    expect(screen.queryByText(/^offers$/i)).not.toBeInTheDocument();
  });
});

describe('SettleSheet — OFFERS pre-selection via offerId prop', () => {
  it('pre-selects an offer when offerId prop matches', () => {
    render(<SettleSheet {...cartProps} offerId="of1" />);

    // The chip should appear selected (aria-pressed="true")
    const chip = screen.getByRole('button', { name: /15% off offer/i });
    expect(chip).toBeInTheDocument();
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });
});
