// client/src/pages/owner/spotmap/__tests__/SettleSheet.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock qrcode.react so QRCodeSVG renders a testable element
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, ...props }) => <svg data-testid="upi-qr" data-value={value} {...props} />,
}));

// Mock axiosInstance — intercepts all axios calls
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

const baseBill = {
  tableId: 'tbl1',
  tableNumber: 3,
  sessionId: 'sess1',
  customerName: 'Ravi',
  customerPhone: '9876543210',
  grandTotal: 260,
  billBreakdown: {
    rawSubtotal: 260,
    manualDiscountAmount: 0,
    chargesTotal: 0,
    roundOff: 0,
    grandTotal: 260,
    charges: [],
  },
  orders: [
    {
      _id: 'o1',
      orderNumber: 'ORD-0001',
      items: [
        { name: 'Cold Coffee', quantity: 1, price: 120 },
        { name: 'Lemonade', quantity: 2, price: 70 },
      ],
      charges: [],
    },
  ],
};

const discountedBill = {
  ...baseBill,
  grandTotal: 234,
  billBreakdown: {
    rawSubtotal: 260,
    manualDiscountAmount: 26,
    chargesTotal: 0,
    roundOff: 0,
    grandTotal: 234,
    charges: [],
  },
};

const discountPresets = [{ name: '10% off', type: 'percent', value: 10 }];
const chargePresets = [{ name: 'Packaging', type: 'flat', value: 15, enabled: true }];

const defaultProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  bill: baseBill,
  discounts: discountPresets,
  charges: chargePresets,
  upiId: 'owner@upi',
  onSettled: vi.fn(),
  onClose: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  // Default: POST discount returns ok; GET bill returns base bill
  axios.post.mockResolvedValue({ data: { ok: true, manualDiscount: {} } });
  axios.get.mockResolvedValue({ data: baseBill });
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SettleSheet', () => {
  it('renders customer name, bill lines, and grand total', () => {
    render(<SettleSheet {...defaultProps} />);
    expect(screen.getByText(/Ravi/)).toBeInTheDocument();
    expect(screen.getByText(/Cold Coffee/)).toBeInTheDocument();
    expect(screen.getByText(/Lemonade/)).toBeInTheDocument();
    // Grand total shown somewhere (subtotal + total both render ₹260 in base fixture)
    expect(screen.getAllByText(/₹260/).length).toBeGreaterThanOrEqual(1);
  });

  it('clicking Discount opens preset picker; picking preset POSTs to /discount then refetches bill', async () => {
    // First GET returns baseBill; after POST refetch returns discountedBill
    axios.get.mockResolvedValueOnce({ data: discountedBill });

    render(<SettleSheet {...defaultProps} />);

    // Open discount picker
    fireEvent.click(screen.getByRole('button', { name: /discount/i }));

    // Preset appears
    const preset = await screen.findByText(/10% off/i);
    fireEvent.click(preset);

    // POST to discount endpoint
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/discount',
        expect.objectContaining({ name: '10% off', type: 'percent', value: 10 })
      )
    );

    // After POST → refetch GET bill
    await waitFor(() =>
      expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/tables/tbl1/bill')
    );
  });

  it('Split mode shows allocation rows; 170+90=260 shows Balanced / ₹0 left', async () => {
    render(<SettleSheet {...defaultProps} />);

    // Click Split chip
    fireEvent.click(screen.getByRole('button', { name: /split/i }));

    // Two allocation rows appear (Cash + UPI by default in split)
    const amountInputs = screen.getAllByRole('spinbutton');
    expect(amountInputs.length).toBeGreaterThanOrEqual(2);

    // Set Cash = 170, UPI = 90 (sum = 260 = grandTotal)
    fireEvent.change(amountInputs[0], { target: { value: '170' } });
    fireEvent.change(amountInputs[1], { target: { value: '90' } });

    // Should show Balanced / ₹0 left
    await waitFor(() => {
      const balEl = screen.getByText(/balanced|₹0 left/i);
      expect(balEl).toBeInTheDocument();
    });
  });

  it('Settle & print is disabled when split does not balance; enabled when balanced', async () => {
    render(<SettleSheet {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /split/i }));

    const amountInputs = screen.getAllByRole('spinbutton');
    // Partial amounts — does not balance
    fireEvent.change(amountInputs[0], { target: { value: '100' } });
    fireEvent.change(amountInputs[1], { target: { value: '100' } });

    // CTA should be disabled (not balanced)
    const settleBtn = screen.getByRole('button', { name: /settle & print bill/i });
    expect(settleBtn).toBeDisabled();

    // Now balance it
    fireEvent.change(amountInputs[1], { target: { value: '160' } });
    await waitFor(() => expect(settleBtn).not.toBeDisabled());
  });

  it('Settle & print with Split POSTs markBillDone with paymentSplits', async () => {
    axios.post.mockResolvedValue({ data: { ok: true } });
    const onSettled = vi.fn();
    render(<SettleSheet {...defaultProps} onSettled={onSettled} />);

    fireEvent.click(screen.getByRole('button', { name: /split/i }));

    const amountInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(amountInputs[0], { target: { value: '170' } });
    fireEvent.change(amountInputs[1], { target: { value: '90' } });

    const settleBtn = await screen.findByRole('button', { name: /settle & print bill/i });
    await waitFor(() => expect(settleBtn).not.toBeDisabled());
    fireEvent.click(settleBtn);

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.objectContaining({
          paymentSplits: expect.arrayContaining([
            expect.objectContaining({ amount: 170 }),
            expect.objectContaining({ amount: 90 }),
          ]),
        })
      )
    );
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  it('shows UPI QR when UPI method chosen and upiId present', async () => {
    render(<SettleSheet {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /^upi$/i }));

    // QR element should appear
    await waitFor(() => {
      const qr = screen.getByTestId('upi-qr');
      expect(qr).toBeInTheDocument();
      expect(qr.getAttribute('data-value')).toMatch(/upi:\/\/pay/);
    });
  });

  it('does NOT show UPI QR when Cash is selected', () => {
    render(<SettleSheet {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));

    expect(screen.queryByTestId('upi-qr')).not.toBeInTheDocument();
  });

  it('self-fetches bill on mount when bill prop is null (production contract)', async () => {
    // Parent passes bill={null} — SettleSheet must self-populate via GET /bill
    axios.get.mockResolvedValueOnce({ data: baseBill });

    render(<SettleSheet {...defaultProps} bill={null} />);

    // Should call GET /restaurants/r1/tables/tbl1/bill on mount
    await waitFor(() =>
      expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/tables/tbl1/bill')
    );

    // Grand total and item line appear WITHOUT any discount action
    await waitFor(() => {
      expect(screen.getAllByText(/₹260/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Cold Coffee/)).toBeInTheDocument();
    });
  });

  it('Settle & print with Cash POSTs paymentMethod cash', async () => {
    axios.post.mockResolvedValue({ data: { ok: true } });
    const onSettled = vi.fn();
    render(<SettleSheet {...defaultProps} onSettled={onSettled} />);

    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /settle & print bill/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.objectContaining({ paymentMethod: 'cash' })
      )
    );
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  it('lets the cashier add customer details when none were captured', async () => {
    const noCust = { ...baseBill, customerName: '', customerPhone: '' };
    axios.get.mockResolvedValueOnce({ data: noCust }); // mount fetch (bill={null})
    axios.patch.mockResolvedValueOnce({ data: { success: true, customerName: 'Asha', customerPhone: '9000000000' } });
    axios.get.mockResolvedValueOnce({ data: { ...noCust, customerName: 'Asha', customerPhone: '9000000000' } }); // refetch after save

    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        bill={null}
        discounts={[]}
        charges={[]}
        upiId={null}
        onSettled={() => {}}
        onClose={() => {}}
      />
    );

    const addBtn = await screen.findByRole('button', { name: /add customer details/i });
    fireEvent.click(addBtn);
    fireEvent.change(screen.getByLabelText(/customer name/i), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '9000000000' } });
    fireEvent.click(screen.getByRole('button', { name: /save customer/i }));

    await waitFor(() =>
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/session-guest',
        expect.objectContaining({ customerName: 'Asha', customerPhone: '9000000000' })
      )
    );
  });
});
