/**
 * OwnerLayout mounts the failed-print banner in AppLayout's alert bar, so it is
 * on every dashboard page. (The banner itself decides whether to show — see
 * components/__tests__/PrintFailureBanner.test.jsx.)
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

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

describe('OwnerLayout — failed-print banner', () => {
  it('passes the banner to the layout\'s alert bar', async () => {
    const axiosMod = await import('../../api/axiosInstance.js');
    axiosMod.default.get.mockResolvedValue({
      data: {
        _id: 'r1', name: 'Test Cafe', segment: 'cafe',
        plan: { tier: 'Growth', isActive: true, currentPeriodEndsAt: null },
        settings: { printerType: 'agent' },
        flags: { printFailureAlerts: true },
      },
    });
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <OwnerLayout />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByTestId('print-failure-banner')).toBeInTheDocument());
  });
});
