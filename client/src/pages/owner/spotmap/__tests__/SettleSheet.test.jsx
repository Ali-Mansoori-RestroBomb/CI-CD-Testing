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
import { RestaurantProvider } from '../../../../context/RestaurantContext.jsx';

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

  it('custom discount: amount + Apply POSTs a fixed manual discount', async () => {
    axios.get.mockResolvedValueOnce({ data: discountedBill });
    render(<SettleSheet {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /discount/i }));
    const input = await screen.findByLabelText(/custom discount value/i);
    fireEvent.change(input, { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /apply custom discount/i }));
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/discount',
        expect.objectContaining({ name: 'Discount', type: 'fixed', value: 50 })
      )
    );
  });

  it('custom discount: % toggle sends a percentage discount', async () => {
    axios.get.mockResolvedValueOnce({ data: discountedBill });
    render(<SettleSheet {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /discount/i }));
    await screen.findByLabelText(/custom discount value/i);
    fireEvent.click(screen.getByRole('button', { name: '%' }));
    fireEvent.change(screen.getByLabelText(/custom discount value/i), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: /apply custom discount/i }));
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/discount',
        expect.objectContaining({ name: 'Discount', type: 'percentage', value: 15 })
      )
    );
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

  it('"Settle" sends print:false; "Settle & print bill" does not', async () => {
    axios.post.mockResolvedValue({ data: { ok: true } });
    const { unmount } = render(<SettleSheet {...defaultProps} onSettled={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /settle without printing/i }));
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/tables/tbl1/bill-done',
        expect.objectContaining({ print: false }),
      ),
    );
    unmount();
    axios.post.mockClear();

    render(<SettleSheet {...defaultProps} onSettled={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /settle & print bill/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const billCall = axios.post.mock.calls.find((c) => String(c[0]).includes('bill-done'));
    expect(billCall?.[1]?.print).not.toBe(false);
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
    // mockResolvedValue, not …Once: the sheet also GETs loyalty/customer-search, and a
    // stray undefined response breaks the render before the form can open.
    axios.get.mockResolvedValue({ data: noCust });
    axios.patch.mockResolvedValue({ data: { success: true, customerName: 'Asha', customerPhone: '9000000000' } });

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

// ─── mode="cart" / mode="order" tests ────────────────────────────────────────

const cartLineItems = [
  { name: 'Espresso', quantity: 2, price: 80 },
  { name: 'Croissant', quantity: 1, price: 90 },
];
const cartTotal = 250; // 2*80 + 90

const cartProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  mode: 'cart',
  lineItems: cartLineItems,
  total: cartTotal,
  discounts: discountPresets,
  upiId: 'owner@upi',
  primaryLabel: 'Pay & punch',
  onConfirm: vi.fn(),
  onClose: vi.fn(),
};

describe('SettleSheet mode="cart"', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders total from props, not a fetch', async () => {
    render(<SettleSheet {...cartProps} />);
    // Total should appear
    expect(screen.getAllByText(/₹250/).length).toBeGreaterThanOrEqual(1);
    // Line items appear
    expect(screen.getByText(/Espresso/)).toBeInTheDocument();
    expect(screen.getByText(/Croissant/)).toBeInTheDocument();
  });

  it('shows custom primaryLabel on the primary button', () => {
    render(<SettleSheet {...cartProps} />);
    expect(screen.getByRole('button', { name: /pay & punch/i })).toBeInTheDocument();
  });

  it('payment chips all render (cash/upi/card/split)', () => {
    render(<SettleSheet {...cartProps} />);
    expect(screen.getByRole('button', { name: /^cash$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^upi$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^card$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^split$/i })).toBeInTheDocument();
  });

  it('primary button click with cash selected calls onConfirm({ paymentMethod: "cash" })', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'cash' }),
        null, // manualDiscount — no discount selected, starts null
        null  // offerPayload — no offer selected
      )
    );
    // Axios must NOT have been called for bill-done
    expect(axios.post).not.toHaveBeenCalledWith(
      expect.stringContaining('bill-done'),
      expect.anything()
    );
  });

  it('primary button with balanced split calls onConfirm({ paymentSplits: [...] })', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole('button', { name: /^split$/i }));

    const amountInputs = screen.getAllByRole('spinbutton');
    fireEvent.change(amountInputs[0], { target: { value: '160' } });
    fireEvent.change(amountInputs[1], { target: { value: '90' } });

    const primaryBtn = screen.getByRole('button', { name: /pay & punch/i });
    await waitFor(() => expect(primaryBtn).not.toBeDisabled());
    fireEvent.click(primaryBtn);

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentSplits: expect.arrayContaining([
            expect.objectContaining({ amount: 160 }),
            expect.objectContaining({ amount: 90 }),
          ]),
        }),
        null, // manualDiscount — no discount applied in this test
        null  // offerPayload — no offer selected
      )
    );
  });

  it('order mode: shows the customerName passed from the punched order (name captured at Fast POS)', () => {
    render(
      <SettleSheet
        {...cartProps}
        mode="order"
        customerName="Meera"
        customerPhone="9812345678"
      />
    );
    // Header must surface the name + phone captured at punch time.
    expect(screen.getByText(/Meera/)).toBeInTheDocument();
    expect(screen.getByText(/9812345678/)).toBeInTheDocument();
    // And the "Add customer details" prompt must NOT appear — we already have them.
    expect(screen.queryByRole('button', { name: /add customer details/i })).not.toBeInTheDocument();
  });

  it('order mode: settle body carries the passed customerName even without re-typing', async () => {
    const onConfirm = vi.fn();
    render(
      <SettleSheet
        {...cartProps}
        mode="order"
        customerName="Meera"
        customerPhone="9812345678"
        onConfirm={onConfirm}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'cash', customerName: 'Meera' }),
        null,
        null
      )
    );
  });

  it('does NOT call axios /bill or /bill-done in cart mode', async () => {
    const onConfirm = vi.fn();
    render(<SettleSheet {...cartProps} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    // No GET /bill fetch
    expect(axios.get).not.toHaveBeenCalled();
    // No POST /bill-done
    expect(axios.post).not.toHaveBeenCalled();
  });
});

// ─── E-bill requires a customer ───────────────────────────────────────────────
// Sending an e-bill on WhatsApp needs BOTH a name and a number: the number to send
// it to, the name so the message and the customer record are not anonymous.
describe('SettleSheet — Settle & e-bill customer capture', () => {
  const noCust = { ...baseBill, customerName: '', customerPhone: '' };
  const sessionProps = {
    restaurantId: 'r1',
    table: { tableId: 'tbl1', tableNumber: 3 },
    bill: null,
    discounts: [],
    charges: [],
    upiId: null,
    ebillEnabled: true,
    onSettled: () => {},
    onClose: () => {},
  };
  const ebillBtn = () => screen.getByRole('button', { name: /settle and send e-bill/i });

  beforeEach(() => { vi.clearAllMocks(); });

  it('asks for name AND number, naming both, when neither was captured', async () => {
    axios.get.mockResolvedValue({ data: noCust });
    render(<SettleSheet {...sessionProps} />);
    fireEvent.click(await screen.findByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());

    // prompts, and does NOT settle
    await waitFor(() => expect(screen.getByText(/name and mobile number/i)).toBeTruthy());
    expect(axios.post).not.toHaveBeenCalled();
    // the form is open, ready to type into
    expect(screen.getByLabelText(/customer name/i)).toBeTruthy();
    expect(screen.getByLabelText(/mobile number/i)).toBeTruthy();
  });

  it('still refuses when only the number is given — the name is required too', async () => {
    axios.get.mockResolvedValue({ data: { ...noCust, customerPhone: '9000000000' } });
    render(<SettleSheet {...sessionProps} />);
    fireEvent.click(await screen.findByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());

    await waitFor(() => expect(screen.getByText(/name/i)).toBeTruthy());
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('saves what was typed and settles in one tap — no separate Save customer step', async () => {
    axios.get.mockResolvedValue({ data: noCust });
    axios.patch.mockResolvedValue({ data: { success: true } });
    axios.post.mockResolvedValue({ data: { success: true } });

    render(<SettleSheet {...sessionProps} />);
    fireEvent.click(await screen.findByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());                       // opens the form
    await screen.findByLabelText(/customer name/i);

    fireEvent.change(screen.getByLabelText(/customer name/i), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '9000000000' } });
    fireEvent.click(ebillBtn());                       // straight to settle

    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/tables/tbl1/session-guest',
      expect.objectContaining({ customerName: 'Asha', customerPhone: '9000000000' }),
    ));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/restaurants/r1/tables/tbl1/bill-done',
      expect.objectContaining({ sendEbill: true }),
    ));
  });

  it('rejects a malformed number instead of settling', async () => {
    axios.get.mockResolvedValue({ data: noCust });
    render(<SettleSheet {...sessionProps} />);
    fireEvent.click(await screen.findByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());
    await screen.findByLabelText(/customer name/i);

    fireEvent.change(screen.getByLabelText(/customer name/i), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '123' } });
    fireEvent.click(ebillBtn());

    // shown both inline under the field and in the error banner
    await waitFor(() => expect(screen.getAllByText(/valid 10-digit mobile number/i).length).toBeGreaterThan(0));
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('does not demand a customer for a plain settle', async () => {
    axios.get.mockResolvedValue({ data: noCust });
    axios.post.mockResolvedValue({ data: { success: true } });

    render(<SettleSheet {...sessionProps} />);
    fireEvent.click(await screen.findByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /settle without printing/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].sendEbill).toBeUndefined();
  });

  it('sends the typed customer with the settle in takeaway (order) mode', async () => {
    const onConfirm = vi.fn();
    render(
      <SettleSheet
        restaurantId="r1"
        table={{ tableId: 'tbl1', tableNumber: 3 }}
        mode="order"
        lineItems={[{ name: 'Chai', quantity: 1, price: 100 }]}
        total={100}
        discounts={[]}
        charges={[]}
        upiId={null}
        ebillEnabled
        onConfirm={onConfirm}
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());
    await screen.findByLabelText(/customer name/i);

    fireEvent.change(screen.getByLabelText(/customer name/i), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '9000000000' } });
    fireEvent.click(ebillBtn());

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ sendEbill: true, customerName: 'Asha', customerPhone: '9000000000' }),
      null,
      null,
    ));
  });
});

describe('SettleSheet e-bill — known customer is filled in (BUG-026 follow-up)', () => {
  beforeEach(() => vi.clearAllMocks());
  const ebillBtn = () => screen.getByRole('button', { name: /settle and send e-bill/i });
  const renderFlash = (props = {}) => render(
    <SettleSheet
      restaurantId="r1"
      table={{ tableId: 'tbl1', tableNumber: 0 }}
      mode="order"
      lineItems={[{ name: 'Chai', quantity: 1, price: 100 }]}
      total={100}
      discounts={[]}
      charges={[]}
      upiId={null}
      ebillEnabled
      customerName="blue shirt"
      onConfirm={() => {}}
      onClose={() => {}}
      {...props}
    />
  );

  it('opens with the name captured at punch, and fills the number of the one saved customer by that name', async () => {
    axios.get.mockImplementation((url) => (url.endsWith('/customers/search')
      ? Promise.resolve({ data: { items: [{ name: 'Blue Shirt', phone: '9000000002' }] } })
      : Promise.resolve({ data: { found: false } })));
    renderFlash();
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());
    const name = await screen.findByLabelText(/customer name/i);
    expect(name.value).toBe('blue shirt');
    await waitFor(() => expect(screen.getByLabelText(/mobile number/i).value).toBe('9000000002'));
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/customers/search', { params: { q: 'blue shirt' } });
  });

  it('several matches: offers the pick-list instead of guessing a number', async () => {
    axios.get.mockImplementation((url) => (url.endsWith('/customers/search')
      ? Promise.resolve({ data: { items: [{ name: 'blue shirt', phone: '9000000002' }, { name: 'blue shirt', phone: '9000000003' }] } })
      : Promise.resolve({ data: { found: false } })));
    renderFlash();
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(ebillBtn());
    await screen.findByText('9000000003');
    expect(screen.getByLabelText(/mobile number/i).value).toBe('');
  });
});

describe('SettleSheet mode="cart" — exempt lines are not double-taxed in the preview', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reverse-computes GST only off the taxable share, exempt share passes through untaxed', () => {
    // Order total is ₹100 Thali (taxable) + ₹5 GST + ₹20 water (exempt) = ₹125.
    // Reversing tax off the WHOLE ₹125 at 5% would be wrong (₹5.95); the exempt
    // share (20/120 of the pre-tax value) must come out first.
    render(
      <RestaurantProvider restaurant={{ settings: { gstRatePercent: 5 } }}>
        <SettleSheet
          {...cartProps}
          lineItems={[
            { name: 'Thali', quantity: 1, price: 100 },
            { name: 'Mineral Water', quantity: 1, price: 20, taxExempt: true },
          ]}
          total={125}
        />
      </RestaurantProvider>,
    );
    expect(screen.getByText('Taxable value')).toBeInTheDocument();
    expect(screen.getAllByText('₹100.00').length).toBeGreaterThan(0); // taxable value
    expect(screen.getAllByText('₹5.00').length).toBeGreaterThan(0);   // total tax
    expect(screen.getByText('GST-exempt items')).toBeInTheDocument();
    expect(screen.getAllByText('₹20.00').length).toBeGreaterThan(0);  // exempt share
  });

  it('with no exempt lines, the exempt row does not render at all', () => {
    render(
      <RestaurantProvider restaurant={{ settings: { gstRatePercent: 5 } }}>
        <SettleSheet {...cartProps} total={cartTotal} />
      </RestaurantProvider>,
    );
    expect(screen.getByText('Taxable value')).toBeInTheDocument();
    expect(screen.queryByText('GST-exempt items')).not.toBeInTheDocument();
  });
});
