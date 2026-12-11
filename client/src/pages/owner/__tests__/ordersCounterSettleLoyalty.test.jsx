// client/src/pages/owner/__tests__/ordersCounterSettleLoyalty.test.jsx
//
// Fix 3 — OrdersPage passes loyalty prop to SettleSheet when:
//   a) restaurant has loyaltyProgram plan feature + settings.loyalty.enabled = true
//   b) the counter order has a customerId (so getCustomerLoyalty can be called)
//
// Tests:
//   1. When loyalty is on + order has customerId: SettleSheet receives loyalty prop with balance.
//   2. When loyalty is on but order has no customerId: SettleSheet receives no loyalty prop (control hidden).
//   3. When loyalty is off: SettleSheet receives no loyalty prop.

import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';

// ── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, ...props }) => (
    <svg data-testid="upi-qr" data-value={value} {...props} />
  ),
}));

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { orders: [], total: 0 } })),
    post: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

// customers API — mock getCustomerLoyalty
vi.mock('../../../api/customers.js', () => ({
  getCustomerLoyalty: vi.fn(),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

// Restaurant with loyalty enabled
const restaurantLoyaltyOn = {
  _id: 'r1',
  segment: 'cafe',
  settings: {
    printerType: 'none',
    discounts: [],
    loyalty: {
      enabled: true,
      earnPointsPer100: 10,
      redeemValuePerPoint: 2,
      minRedeemPoints: 50,
    },
  },
  paymentConfig: { upiId: null },
  plan: { tier: 'growth', isActive: true, featureOverrides: { loyaltyProgram: true } },
  flags: {},
  integrations: {},
};

// Restaurant with loyalty disabled
const restaurantLoyaltyOff = {
  ...restaurantLoyaltyOn,
  settings: { ...restaurantLoyaltyOn.settings, loyalty: { enabled: false } },
};

let mockRestaurant = restaurantLoyaltyOn;

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

// useSearchParams now used by OrdersPage — stub to avoid needing a Router wrapper.
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => null,
}));

vi.mock('../../../hooks/useAggregatorRing.js', () => ({
  default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }),
}));

vi.mock('../../../services/printDispatcher.js', () => ({
  dispatchPrint: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/AggregatorRingModal.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/AudioUnlockBanner.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/DynoSyncStatus.jsx', () => ({
  default: () => null,
}));

// Capture props passed to SettleSheet
let capturedSettleSheetProps = null;
vi.mock('../spotmap/SettleSheet.jsx', () => ({
  default: (props) => {
    capturedSettleSheetProps = props;
    return (
      <div role="dialog">
        <button onClick={props.onClose}>Close</button>
      </div>
    );
  },
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import { getCustomerLoyalty } from '../../../api/customers.js';
import OrdersPage from '../OrdersPage.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const ORDER_WITH_CUSTOMER = {
  _id: 'ord1',
  orderNumber: 'ORD-0001',
  tokenNumber: 42,
  orderType: 'counter',
  tableType: 'counter',
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Priya',
  customerPhone: '9123456789',
  customerId: 'cust1',
  total: 200,
  items: [{ name: 'Coffee', quantity: 1, price: 200 }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

const ORDER_WITHOUT_CUSTOMER = {
  ...ORDER_WITH_CUSTOMER,
  _id: 'ord2',
  customerId: null,
  customerPhone: '',
  customerName: '',
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('OrdersPage — settle loyalty threading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedSettleSheetProps = null;
    mockRestaurant = restaurantLoyaltyOn;
  });

  it('passes loyalty prop with balance when loyalty on + order has customerId', async () => {
    getCustomerLoyalty.mockResolvedValue({ data: { balance: 180, transactions: [] } });
    axios.get.mockResolvedValue({ data: { orders: [ORDER_WITH_CUSTOMER], total: 1 } });

    render(<OrdersPage />);

    const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
    await userEvent.click(settleBtn);

    // Wait for async openSettleSheet to fetch loyalty
    await waitFor(() => {
      expect(capturedSettleSheetProps?.loyalty).toBeDefined();
      expect(capturedSettleSheetProps.loyalty.enabled).toBe(true);
      expect(capturedSettleSheetProps.loyalty.balance).toBe(180);
      expect(capturedSettleSheetProps.loyalty.redeemValuePerPoint).toBe(2);
      expect(capturedSettleSheetProps.loyalty.minRedeemPoints).toBe(50);
    });

    expect(getCustomerLoyalty).toHaveBeenCalledWith('r1', 'cust1');
  });

  it('passes no loyalty prop when order has no customerId (control hidden)', async () => {
    axios.get.mockResolvedValue({ data: { orders: [ORDER_WITHOUT_CUSTOMER], total: 1 } });

    render(<OrdersPage />);

    const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
    await userEvent.click(settleBtn);

    // Dialog appears
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    // loyalty should be undefined/null (no API call made)
    expect(capturedSettleSheetProps?.loyalty).toBeFalsy();
    expect(getCustomerLoyalty).not.toHaveBeenCalled();
  });

  it('passes no loyalty prop when loyalty is disabled on restaurant', async () => {
    mockRestaurant = restaurantLoyaltyOff;
    axios.get.mockResolvedValue({ data: { orders: [ORDER_WITH_CUSTOMER], total: 1 } });

    render(<OrdersPage />);

    const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
    await userEvent.click(settleBtn);

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    expect(capturedSettleSheetProps?.loyalty).toBeFalsy();
    expect(getCustomerLoyalty).not.toHaveBeenCalled();
  });

  it('still opens settle sheet even when getCustomerLoyalty rejects (best-effort)', async () => {
    getCustomerLoyalty.mockRejectedValue(new Error('Network error'));
    axios.get.mockResolvedValue({ data: { orders: [ORDER_WITH_CUSTOMER], total: 1 } });

    render(<OrdersPage />);

    const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
    await userEvent.click(settleBtn);

    // Dialog should still appear
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    // loyalty prop is null (fetch failed, best-effort)
    expect(capturedSettleSheetProps?.loyalty).toBeFalsy();
  });
});
