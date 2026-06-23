// client/src/pages/owner/__tests__/customersLoyalty.test.jsx
//
// TDD for Task 6: Loyalty points column + balance/history/adjust drawer.
//
// RED phase: Points column and drawer loyalty section don't exist yet.
// GREEN phase: after implementing the Points column + loyalty section.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('../../../api/customers.js', () => ({
  getCustomerLoyalty: vi.fn(),
  adjustCustomerLoyalty: vi.fn(),
}));

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../components/ui/Badge.jsx', () => ({
  default: ({ children }) => <span>{children}</span>,
}));

vi.mock('../../../components/ui/EmptyState.jsx', () => ({
  default: ({ title }) => <div>{title}</div>,
}));

vi.mock('../../../components/ui/Skeleton.jsx', () => ({
  SkeletonCard: () => <div data-testid="skeleton" />,
}));

// Stub CustomerDetailDrawer so CustomersPage tests stay fast
vi.mock('../CustomerDetailDrawer.jsx', () => ({
  default: ({ customerId, onClose }) => (
    <div data-testid="drawer" data-customer-id={customerId}>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import { getCustomerLoyalty, adjustCustomerLoyalty } from '../../../api/customers.js';
import CustomersPage from '../CustomersPage.jsx';
import CustomerDetailDrawer from '../CustomerDetailDrawer.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const CUSTOMER = {
  _id: 'cust1',
  name: 'Priya Sharma',
  phone: '9876543210',
  orderCount: 5,
  totalSpend: 1500,
  lastSeenAt: new Date().toISOString(),
  segment: 'regular',
  tags: [],
  loyaltyPoints: 120,
};

const LOYALTY_DATA = {
  balance: 120,
  transactions: [
    { type: 'earn', points: 20, createdAt: '2026-06-01T10:00:00.000Z' },
    { type: 'redeem', points: -50, createdAt: '2026-06-10T14:00:00.000Z' },
  ],
};

// ── CustomersPage — Points column ─────────────────────────────────────────────

describe('CustomersPage — Points column', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.get.mockResolvedValue({
      data: {
        customers: [CUSTOMER],
        total: 1,
        summary: { total: 1, newThisMonth: 0, vip: 0, churned: 0 },
      },
    });
  });

  it('renders a "Points" column header in the customers table', async () => {
    render(<CustomersPage />);
    await waitFor(() =>
      expect(screen.getByRole('columnheader', { name: /^points$/i })).toBeInTheDocument()
    );
  });

  it('displays the loyaltyPoints value (120) for the customer row', async () => {
    render(<CustomersPage />);
    await waitFor(() => expect(screen.getByText('120')).toBeInTheDocument());
  });

  it('shows "—" when loyaltyPoints is 0 or absent', async () => {
    axios.get.mockResolvedValue({
      data: {
        customers: [{ ...CUSTOMER, loyaltyPoints: 0 }],
        total: 1,
        summary: { total: 1, newThisMonth: 0, vip: 0, churned: 0 },
      },
    });
    render(<CustomersPage />);
    await waitFor(() => expect(screen.getByText('—')).toBeInTheDocument());
  });
});

// ── CustomerDetailDrawer — loyalty section ────────────────────────────────────

// For drawer tests we import CustomerDetailDrawer directly (un-mocked).
// We need to un-mock it and re-import. Use a separate describe block with
// a factory import so we get the real component.

describe('CustomerDetailDrawer — loyalty balance, history, adjust', () => {
  // We need the real CustomerDetailDrawer, not the stub above.
  // Clear the module mock and re-import via an inline dynamic require.
  // Since vitest module mocking is hoisted, we use a separate vi.importActual.

  let RealDrawer;

  beforeEach(async () => {
    vi.clearAllMocks();

    // Provide a minimal customer detail GET response
    axios.get.mockResolvedValue({
      data: {
        customer: {
          _id: 'cust1',
          name: 'Priya Sharma',
          phone: '9876543210',
          segment: 'regular',
          tags: [],
          notes: [],
          firstSeenAt: '2025-01-01T00:00:00.000Z',
          lastSeenAt: new Date().toISOString(),
          loyaltyPoints: 120,
        },
        orders: [],
        favoriteItems: [],
        stats: { totalOrders: 5, totalSpend: 1500, avgOrderValue: 300, daysSinceLastVisit: 2 },
      },
    });

    getCustomerLoyalty.mockResolvedValue({ data: LOYALTY_DATA });
    adjustCustomerLoyalty.mockResolvedValue({ data: { balance: 140, transactions: [] } });

    // Re-import the real component each time (vi.importActual bypasses the mock)
    const mod = await vi.importActual('../CustomerDetailDrawer.jsx');
    RealDrawer = mod.default;
  });

  function renderDrawer() {
    return render(
      <RealDrawer
        customerId="cust1"
        restaurantId="r1"
        onClose={vi.fn()}
      />
    );
  }

  it('shows the loyalty points balance (120)', async () => {
    renderDrawer();
    await waitFor(() => getCustomerLoyalty.mock.calls.length > 0);
    await waitFor(() =>
      expect(screen.getByTestId('loyalty-balance')).toHaveTextContent('120')
    );
  });

  it('renders both transactions (earn +20 and redeem -50)', async () => {
    renderDrawer();
    await waitFor(() => getCustomerLoyalty.mock.calls.length > 0);
    await waitFor(() => {
      expect(screen.getByText(/\+20/)).toBeInTheDocument();
      expect(screen.getByText(/-50/)).toBeInTheDocument();
    });
  });

  it('shows "earn" and "redeem" transaction type labels', async () => {
    renderDrawer();
    await waitFor(() => getCustomerLoyalty.mock.calls.length > 0);
    await waitFor(() => {
      expect(screen.getByText(/earn/i)).toBeInTheDocument();
      expect(screen.getByText(/redeem/i)).toBeInTheDocument();
    });
  });

  it('calls adjustCustomerLoyalty with the entered points on Adjust submit', async () => {
    renderDrawer();
    await waitFor(() => getCustomerLoyalty.mock.calls.length > 0);
    await waitFor(() => screen.getByTestId('loyalty-balance'));

    // Enter a points value and submit
    const pointsInput = screen.getByLabelText(/adjust points/i);
    fireEvent.change(pointsInput, { target: { value: '20' } });

    const submitBtn = screen.getByRole('button', { name: /apply/i });
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(adjustCustomerLoyalty).toHaveBeenCalledWith('r1', 'cust1', expect.objectContaining({ points: 20 }))
    );
  });

  it('refetches loyalty data after a successful adjust', async () => {
    renderDrawer();
    await waitFor(() => getCustomerLoyalty.mock.calls.length > 0);
    await waitFor(() => screen.getByTestId('loyalty-balance'));

    const pointsInput = screen.getByLabelText(/adjust points/i);
    fireEvent.change(pointsInput, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));

    await waitFor(() => expect(getCustomerLoyalty).toHaveBeenCalledTimes(2));
  });
});
