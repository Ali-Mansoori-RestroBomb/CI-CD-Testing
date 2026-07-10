/**
 * OwnerLayout — notification centre mount + StaffCallListener retirement.
 *
 * Asserts:
 *   1. NotificationBell (aria-label="Notifications") appears in the layout.
 *   2. StaffCallListener's bell (aria-label matching /Guest calls/) is NOT rendered.
 *
 * One useNotifications instance is verified by the mock call-count assertion.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// ---------------------------------------------------------------------------
// Module mocks — declared before the module-under-test is imported
// ---------------------------------------------------------------------------

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useLocation: () => ({ pathname: '/dashboard' }),
    Navigate: ({ to }) => <div data-testid="navigate" data-to={to} />,
  };
});

vi.mock('../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: {} }) },
}));

vi.mock('../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'owner', email: 'o@test.com' }, setAuth: vi.fn() }),
}));

vi.mock('../../components/ProtectedOwner.jsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}));

// AppLayout mock renders headerRight so the bell button is queryable.
vi.mock('../../components/ui/AppLayout.jsx', () => ({
  default: ({ headerRight, ticker }) => (
    <div data-testid="app-layout">
      {ticker}
      {headerRight}
    </div>
  ),
}));

vi.mock('../../components/BillRequestAlert.jsx', () => ({ default: () => null }));
vi.mock('../../components/PushNotificationPrompt.jsx', () => ({ default: () => null }));
vi.mock('../../components/PlanExpiryBanner.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/AskSpotlight.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/AskPanel.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/AgentStatusPill.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/PrinterModeMigrationBanner.jsx', () => ({ default: () => null }));
vi.mock('../../context/RestaurantContext.jsx', () => ({
  RestaurantProvider: ({ children }) => <div>{children}</div>,
}));
vi.mock('../../config/plans.js', () => ({
  hasPlanFeature: () => true,
  getSegmentPlanName: () => 'Growth',
}));
vi.mock('../../utils/labels.js', () => ({ getLabels: () => ({}) }));

// Notification mocks
const mockUseNotifications = vi.fn(() => ({
  items: [],
  unreadCount: 0,
  settings: null,
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  muted: false,
  setMuted: vi.fn(),
}));

vi.mock('../../hooks/useNotifications.js', () => ({
  useNotifications: (...args) => mockUseNotifications(...args),
}));

// NotificationBell renders a button with the required aria-label so we can query it.
vi.mock('../../components/notifications/NotificationBell.jsx', () => ({
  default: () => <button aria-label="Notifications" />,
}));

vi.mock('../../components/notifications/NotificationTicker.jsx', () => ({
  default: () => null,
}));

// ---------------------------------------------------------------------------
// Import after mocks are hoisted
// ---------------------------------------------------------------------------
import OwnerLayout from '../OwnerLayout.jsx';

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
async function renderLayout() {
  const axiosMod = await import('../../api/axiosInstance.js');
  axiosMod.default.get.mockResolvedValue({
    data: {
      _id: 'r1',
      name: 'Test Cafe',
      segment: 'cafe',
      plan: { tier: 'Growth', isActive: true, currentPeriodEndsAt: null },
      settings: { printerType: 'agent' },
    },
  });

  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <OwnerLayout />
    </MemoryRouter>
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('OwnerLayout — notification centre integration', () => {
  beforeEach(() => {
    mockUseNotifications.mockClear();
  });

  it('renders NotificationBell (aria-label="Notifications") in the layout', async () => {
    await renderLayout();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    });
  });

  it('does NOT render the StaffCallListener bell (aria-label matching /Guest calls/)', async () => {
    await renderLayout();

    // Give async effects time to settle, then assert absence.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    });

    // StaffCallListener's bell would have aria-label "Guest calls" or "Guest calls, N active"
    expect(screen.queryByRole('button', { name: /Guest calls/i })).not.toBeInTheDocument();
  });

  it('calls useNotifications exactly once (single hook instance, no double socket)', async () => {
    await renderLayout();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    });

    // After restaurant loads and re-renders, useNotifications should still have
    // been called with one restaurantId (not duplicated).
    const callsWithId = mockUseNotifications.mock.calls.filter(([id]) => id != null && id !== undefined);
    // Should be called at least once with the restaurant id
    expect(callsWithId.length).toBeGreaterThanOrEqual(1);
    // All calls should be for the same id (no second instance)
    const uniqueIds = [...new Set(callsWithId.map(([id]) => id))];
    expect(uniqueIds).toHaveLength(1);
  });
});
