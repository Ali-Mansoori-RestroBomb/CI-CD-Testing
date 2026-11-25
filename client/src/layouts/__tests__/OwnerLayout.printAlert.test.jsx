/**
 * OwnerLayout mounts the failed-print banner in AppLayout's alert bar, so it is
 * on every dashboard page. (The banner itself decides whether to show — see
 * components/__tests__/PrintFailureBanner.test.jsx.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// vi.hoisted: the mock factories below run before ordinary module code.
const { locationRef, roleRef } = vi.hoisted(() => ({
  locationRef: { current: '/dashboard' },
  roleRef: { current: 'owner' },
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useLocation: () => ({ pathname: locationRef.current }),
    Navigate: ({ to }) => <div data-testid="navigate" data-to={to} />,
  };
});

vi.mock('../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: {} }) },
}));

vi.mock('../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: roleRef.current, email: 'o@test.com' }, setAuth: vi.fn() }),
}));

vi.mock('../../components/ProtectedOwner.jsx', () => ({
  default: ({ children }) => <div>{children}</div>,
}));

// AppLayout mock renders headerRight so the bell button is queryable.
vi.mock('../../components/ui/AppLayout.jsx', () => ({
  default: ({ alertBar }) => <div data-testid="app-layout">{alertBar}</div>,
}));
vi.mock('../../components/PrintFailureBanner.jsx', () => ({
  default: () => <div data-testid="print-failure-banner" />,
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

// NotificationBell renders a button with the required aria-label so we can query it.
vi.mock('../../components/notifications/NotificationBell.jsx', () => ({
  default: () => <button aria-label="Notifications" />,
}));

vi.mock('../../components/notifications/NotificationTicker.jsx', () => ({
  default: () => null,
}));

import OwnerLayout from '../OwnerLayout.jsx';

async function renderLayout(flags) {
  const axiosMod = await import('../../api/axiosInstance.js');
  axiosMod.default.get.mockResolvedValue({
    data: {
      _id: 'r1', name: 'Test Cafe', segment: 'restro',
      plan: { tier: 'Growth', isActive: true, currentPeriodEndsAt: null },
      settings: { printerType: 'agent' },
      flags,
    },
  });
  return render(
    <MemoryRouter initialEntries={[locationRef.current]}>
      <OwnerLayout />
    </MemoryRouter>
  );
}

describe('OwnerLayout — failed-print banner', () => {
  beforeEach(() => { locationRef.current = '/dashboard'; roleRef.current = 'owner'; });

  it('passes the banner to the layout\'s alert bar when the flag is on', async () => {
    await renderLayout({ printFailureAlerts: true });
    await waitFor(() => expect(screen.getByTestId('print-failure-banner')).toBeInTheDocument());
  });

  it('passes no alert bar at all while the flag is off', async () => {
    await renderLayout({});
    await waitFor(() => expect(screen.getByTestId('app-layout')).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('print-failure-banner')).not.toBeInTheDocument();
  });

  // Deliberate: /kitchen renders inside OwnerLayout for kitchen staff, and the
  // kitchen is exactly who misses the tickets when the KOT printer stops. The
  // banner there is list-only for the kitchen role (no Reprint/Dismiss — see
  // PrintFailureBanner.test.jsx). Paired TV screens are NOT covered: they use
  // KdsDeviceLayout and are not in the staff socket room.
  it('also shows on /kitchen for kitchen staff', async () => {
    locationRef.current = '/kitchen';
    roleRef.current = 'kitchen';
    await renderLayout({ printFailureAlerts: true });
    await waitFor(() => expect(screen.getByTestId('print-failure-banner')).toBeInTheDocument());
  });
});
