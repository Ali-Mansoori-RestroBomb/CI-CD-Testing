import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Mock axios so api module doesn't fail on import
vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: vi.fn().mockResolvedValue({ data: {} }),
      post: vi.fn().mockResolvedValue({ data: {} }),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: vi.fn() },
      },
    }),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  },
}));

// Mock orderStorage so loadSession doesn't hit localStorage
vi.mock('../../../orderStorage.js', () => ({
  loadSession: () => ({ orders: [], restaurantName: '', tableNumber: null }),
}));

// Mock BillView — we only care about the counter token block in this test
vi.mock('../../../BillView.jsx', () => ({
  default: () => <div data-testid="bill-view" />,
}));

function buildCounterCtx(overrides = {}) {
  return {
    sessionBasePath: '/r/RID/counter/TOK',
    tableInfo: { restaurantId: 'RID', tableNumber: null, restaurantName: 'Test Cafe' },
    effectiveTableToken: 'TOK',
    currentOrderFromStorage: {
      orderType: 'counter',
      tokenNumber: 7,
      status: 'ready',
      orderNumber: 'ORD-0007',
    },
    currentOrderStatus: 'ready',
    currentOrderStatusLabel: 'Ready',
    orderResult: null,
    handleClearCurrentOrderAndOrderAgain: vi.fn(),
    sessionOrders: [],
    requestBillLoading: false,
    requestBillSent: false,
    billRequestedAt: null,
    requestedAt: null,
    paymentConfig: null,
    sessionPaymentStatus: null,
    payingOnline: false,
    menu: null,
    customerBill: null,
    handlePayBillOnline: vi.fn(),
    handleViewOrderStatus: vi.fn(),
    handleRequestBill: vi.fn(),
    handleBillOrderMore: vi.fn(),
    isCounter: true,
    ...overrides,
  };
}

// Mock the CustomerSessionContext to inject the counter order scenario
vi.mock('../../../context/CustomerSessionContext.jsx', () => {
  let _ctx = null;
  return {
    useCustomerSession: () => {
      if (!_ctx) throw new Error('ctx not set');
      return _ctx;
    },
    // expose setter so tests can configure it
    __setCtx: (c) => { _ctx = c; },
  };
});

// Import after mocks are established
import * as ctxModule from '../../../context/CustomerSessionContext.jsx';
import OrdersPage from '../OrdersPage.jsx';

describe('OrdersPage counter token display', () => {
  it('shows #7 token and collect banner when order is counter + ready', () => {
    ctxModule.__setCtx(buildCounterCtx());

    render(
      <MemoryRouter>
        <OrdersPage />
      </MemoryRouter>
    );

    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText(/collect at the counter/i)).toBeInTheDocument();
  });

  it('shows token from orderResult when currentOrderFromStorage is null (just-placed counter order)', () => {
    ctxModule.__setCtx(
      buildCounterCtx({
        orderResult: {
          orderType: 'counter',
          tokenNumber: 9,
          status: 'preparing',
          orderNumber: 'ORD-0009',
        },
        currentOrderFromStorage: null,
        currentOrderStatus: 'preparing',
        currentOrderStatusLabel: 'Preparing',
      })
    );

    render(
      <MemoryRouter>
        <OrdersPage />
      </MemoryRouter>
    );

    expect(screen.getByText('#9')).toBeInTheDocument();
    // not ready yet — collect banner should NOT appear
    expect(screen.queryByText(/collect at the counter/i)).toBeNull();
  });

  it('does NOT show counter token block for a dine_in order', () => {
    ctxModule.__setCtx(
      buildCounterCtx({
        currentOrderFromStorage: {
          orderType: 'dine_in',
          tokenNumber: null,
          status: 'received',
          orderNumber: 'ORD-0008',
        },
        currentOrderStatus: 'received',
        currentOrderStatusLabel: 'Received',
        isCounter: false,
      })
    );

    render(
      <MemoryRouter>
        <OrdersPage />
      </MemoryRouter>
    );

    expect(screen.queryByText(/#7/)).toBeNull();
    expect(screen.queryByText(/collect at the counter/i)).toBeNull();
  });
});
