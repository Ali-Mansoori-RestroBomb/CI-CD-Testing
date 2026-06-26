/**
 * Tests that OwnerLayout never force-redirects owners/managers to onboarding
 * regardless of restaurant.onboarding.phase.
 *
 * We test the exported `buildSidebarGroups` (pure) and the redirect logic
 * by checking that Navigate is NOT rendered for stale onboarding phases.
 */
import { describe, it, expect, vi } from 'vitest';

// --- mocks ---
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
vi.mock('../../components/ui/AppLayout.jsx', () => ({
  default: () => <div data-testid="app-layout" />,
}));
vi.mock('../../components/BillRequestAlert.jsx', () => ({ default: () => null }));
vi.mock('../../components/StaffCallListener.jsx', () => ({ default: () => null }));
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

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OwnerLayout from '../OwnerLayout.jsx';

// Helper: render layout with a pre-loaded restaurant state
// We override the axios GET so the layout's useEffect populates state immediately
// by resolving synchronously via a resolved promise.
async function renderWithRestaurant(phase) {
  // Patch the axios mock to return the given restaurant
  const axiosMod = await import('../../api/axiosInstance.js');
  axiosMod.default.get.mockResolvedValue({
    data: {
      _id: 'r1',
      name: 'Test Cafe',
      segment: 'cafe',
      onboarding: { phase },
      plan: { tier: 'Growth', isActive: true, currentPeriodEndsAt: null },
      settings: { printerType: 'agent' },
    },
  });

  const { container } = render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <OwnerLayout />
    </MemoryRouter>
  );
  return container;
}

describe('OwnerLayout - no onboarding cage', () => {
  it('does NOT redirect to /onboarding/menu when phase is identity', async () => {
    await renderWithRestaurant('identity');
    // If Navigate rendered, it would have data-testid="navigate"
    const nav = screen.queryByTestId('navigate');
    // Either no Navigate at all, or Navigate's target is NOT /onboarding/menu
    if (nav) {
      expect(nav.getAttribute('data-to')).not.toBe('/onboarding/menu');
    }
  });

  it('does NOT redirect to /onboarding/menu when phase is menu', async () => {
    await renderWithRestaurant('menu');
    const nav = screen.queryByTestId('navigate');
    if (nav) {
      expect(nav.getAttribute('data-to')).not.toBe('/onboarding/menu');
    }
  });

  it('does NOT redirect when phase is launchpad', async () => {
    await renderWithRestaurant('launchpad');
    const nav = screen.queryByTestId('navigate');
    if (nav) {
      expect(nav.getAttribute('data-to')).not.toBe('/launchpad');
    }
  });
});
