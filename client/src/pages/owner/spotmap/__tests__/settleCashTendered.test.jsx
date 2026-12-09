// client/src/pages/owner/spotmap/__tests__/settleCashTendered.test.jsx
//
// flags.cashTendered — "Cash received" / "Return to customer" on the settle sheet.
// La Tinns, 2026-11-16: "Customer given 500 and bill amt 493 ... should show the
// return 7 rupees". The arithmetic itself is pinned in utils/__tests__/cashChange.test.js;
// this file is about the block appearing in the right place and only when asked for.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, ...props }) => <svg data-testid="upi-qr" data-value={value} {...props} />,
}));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));

import axios from '../../../../api/axiosInstance.js';
import SettleSheet from '../SettleSheet.jsx';
import { RestaurantProvider } from '../../../../context/RestaurantContext.jsx';

// A ₹493 bill, so the figures are the ones the request actually named.
const bill = {
  tableId: 'tbl1',
  tableNumber: 3,
  sessionId: 'sess1',
  grandTotal: 493,
  billBreakdown: {
    rawSubtotal: 493, manualDiscountAmount: 0, chargesTotal: 0,
    roundOff: 0, grandTotal: 493, charges: [],
  },
  orders: [{ _id: 'o1', orderNumber: 'ORD-0001', items: [{ name: 'Pasta', quantity: 1, price: 493 }], charges: [] }],
};

const props = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  bill,
  discounts: [],
  charges: [],
  upiId: 'owner@upi',
  onSettled: vi.fn(),
  onClose: vi.fn(),
};

function renderSheet({ cashTendered }) {
  return render(
    <RestaurantProvider restaurant={{ _id: 'r1', flags: { cashTendered }, settings: {} }}>
      <SettleSheet {...props} />
    </RestaurantProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  axios.post.mockResolvedValue({ data: { ok: true } });
  axios.get.mockResolvedValue({ data: bill });
});

describe('cash received / change on the settle sheet', () => {
  it('is absent for a store that has not asked for it', () => {
    renderSheet({ cashTendered: false });
    expect(screen.queryByLabelText(/cash received/i)).not.toBeInTheDocument();
  });

  it('₹500 against a ₹493 bill shows ₹7 to return', () => {
    renderSheet({ cashTendered: true });
    fireEvent.change(screen.getByLabelText(/cash received/i), { target: { value: '500' } });
    expect(screen.getByText(/return to customer/i)).toBeInTheDocument();
    expect(screen.getByText('₹7.00')).toBeInTheDocument();
  });

  it('a quick-tender chip fills the box, so the common note is one tap', () => {
    renderSheet({ cashTendered: true });
    // tenderSuggestions(493) → 493, 500, 1000, 2000
    fireEvent.click(screen.getByRole('button', { name: '₹500' }));
    expect(screen.getByLabelText(/cash received/i)).toHaveValue('500');
    expect(screen.getByText('₹7.00')).toBeInTheDocument();
  });

  it('too small a note says what is still to collect, not a change figure', () => {
    renderSheet({ cashTendered: true });
    fireEvent.change(screen.getByLabelText(/cash received/i), { target: { value: '400' } });
    expect(screen.getByText(/still to collect/i)).toBeInTheDocument();
    expect(screen.getByText('₹93.00')).toBeInTheDocument();
    expect(screen.queryByText(/return to customer/i)).not.toBeInTheDocument();
  });

  it('exact money says so rather than showing ₹0 to hand back', () => {
    renderSheet({ cashTendered: true });
    fireEvent.change(screen.getByLabelText(/cash received/i), { target: { value: '493' } });
    expect(screen.getByText(/no change due/i)).toBeInTheDocument();
  });

  it('shows nothing until an amount is typed', () => {
    renderSheet({ cashTendered: true });
    expect(screen.getByLabelText(/cash received/i)).toHaveValue('');
    expect(screen.queryByText(/return to customer/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/still to collect/i)).not.toBeInTheDocument();
  });

  it('belongs to cash only — switching to UPI takes the box and any stale figure away', () => {
    renderSheet({ cashTendered: true });
    fireEvent.change(screen.getByLabelText(/cash received/i), { target: { value: '500' } });
    expect(screen.getByText('₹7.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^upi$/i }));
    expect(screen.queryByLabelText(/cash received/i)).not.toBeInTheDocument();
    // And coming back must not resurrect the old entry against a possibly-changed bill.
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    expect(screen.getByLabelText(/cash received/i)).toHaveValue('');
  });

  it('does not send the tendered amount anywhere — it is a counter aid, not a record', async () => {
    renderSheet({ cashTendered: true });
    fireEvent.change(screen.getByLabelText(/cash received/i), { target: { value: '500' } });
    for (const call of axios.post.mock.calls) {
      expect(JSON.stringify(call[1] ?? {})).not.toContain('500');
    }
  });
});
