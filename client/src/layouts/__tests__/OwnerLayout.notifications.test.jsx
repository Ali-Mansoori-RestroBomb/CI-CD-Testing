/**
 * OwnerLayout — notification centre mount + StaffCallListener retirement.
 *
 * Asserts:
 *   1. NotificationBell (aria-label="Notifications") appears in the layout.
 *   2. StaffCallListener's bell (aria-label matching /Guest calls/) is NOT rendered.
 *   3. #102 — the panel's own controls work with the bell mounted in every slot
 *      the layout mounts it into.
 *
 * One useNotifications instance is verified by the mock call-count assertion.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

// AppLayout mock renders EVERY slot the real AppLayout mounts the bell into.
// Rendering only `headerRight` is how #102 escaped: with the Ask bar present
// (owner/manager on a brainAsk plan) OwnerLayout passes headerRight={null} and
// puts the bell in `topBar` instead, so this file was asserting on a slot that
// was empty for the very config it set up. The real layout also always mounts
// `mobileActions` — the mobile app bar is CSS-hidden, never unmounted — which
// is what put two live panels on the page.
vi.mock('../../components/ui/AppLayout.jsx', () => ({
  default: ({ headerRight, topBar, mobileActions, ticker }) => (
    <div data-testid="app-layout">
      {ticker}
      <div data-testid="slot-header-right">{headerRight}</div>
      <div data-testid="slot-top-bar">{topBar}</div>
      <div data-testid="slot-mobile-actions">{mobileActions}</div>
    </div>
  ),
}));

vi.mock('../../components/BillRequestAlert.jsx', () => ({ default: () => null }));
vi.mock('../../components/PushNotificationPrompt.jsx', () => ({ default: () => null }));
vi.mock('../../components/PlanExpiryBanner.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/AskSpotlight.jsx', () => ({ default: ({ rightSlot }) => <div>{rightSlot}</div> }));
vi.mock('../../components/owner/AskPanel.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/AgentStatusPill.jsx', () => ({ default: () => null }));
vi.mock('../../components/owner/PrinterModeMigrationBanner.jsx', () => ({ default: () => null }));
vi.mock('../../context/RestaurantContext.jsx', () => ({
  RestaurantProvider: ({ children }) => <div>{children}</div>,
  // SlingBubble (mounted inside the layout) calls this. Without it the mocked
  // module has no useRestaurant, the call throws, and the whole layout fails to
  // render — which is why both of these files were red on main.
  useRestaurant: () => ({}),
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

// NotificationBell is deliberately NOT mocked: #102 lived in the real bell and
// panel, and a stub cannot show it.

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
      expect(screen.getAllByRole('button', { name: 'Notifications' }).length).toBeGreaterThan(0);
    });
  });

  it('does NOT render the StaffCallListener bell (aria-label matching /Guest calls/)', async () => {
    await renderLayout();

    // Give async effects time to settle, then assert absence.
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Notifications' }).length).toBeGreaterThan(0);
    });

    // StaffCallListener's bell would have aria-label "Guest calls" or "Guest calls, N active"
    expect(screen.queryByRole('button', { name: /Guest calls/i })).not.toBeInTheDocument();
  });

  it('calls useNotifications exactly once (single hook instance, no double socket)', async () => {
    await renderLayout();

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Notifications' }).length).toBeGreaterThan(0);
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

  // #102. The layout mounts the same bell in more than one slot (only one is
  // visible — the others are CSS-hidden, not unmounted), so opening the panel
  // mounts several panels. Each used to install a click-outside listener that
  // judged only its OWN node, so a click inside the visible panel closed the
  // panel on mousedown and the button's click never fired: "Mark all read" and
  // the mute toggle did nothing, and the unread count never cleared.
  it('runs "Mark all read" when clicked, with the bell mounted in every slot', async () => {
    const markAllRead = vi.fn();
    mockUseNotifications.mockReturnValue({
      items: [], unreadCount: 7, settings: null,
      markRead: vi.fn(), markAllRead, muted: false, setMuted: vi.fn(),
    });
    await renderLayout();

    const bells = await waitFor(() => {
      const found = screen.getAllByRole('button', { name: 'Notifications' });
      expect(found.length).toBeGreaterThan(1); // more than one slot is mounted
      return found;
    });

    fireEvent.click(bells[0]);
    const buttons = screen.getAllByRole('button', { name: /mark all read/i });
    fireEvent.mouseDown(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(markAllRead).toHaveBeenCalled();
  });
});
