/**
 * Regression matrix for the role-based landing redirects in OwnerLayout.
 *
 * The supervisor-login crash was a rules-of-hooks violation: the role-redirect
 * `return <Navigate>` blocks sat ABOVE some hooks, and the supervisor guard depends
 * on `restaurant` (async), so it flipped between renders → the hook count changed →
 * React #300 ("rendered fewer hooks") → the app's error boundary showed
 * "Something went wrong."
 *
 * This renders the real OwnerLayout for EVERY dashboard role with `restaurant`
 * arriving async (the exact condition that crashed), and asserts each role lands on
 * the right page WITHOUT a hooks crash. If any role ever re-introduces a conditional
 * return above a hook, the async-restaurant flip makes this fail.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ role: 'owner' }));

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
  useAuthStore: (sel) => sel({ user: { role: h.role, email: 'x@test.com', id: 'u1' }, setAuth: vi.fn() }),
}));

vi.mock('../../components/ProtectedOwner.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../components/ui/AppLayout.jsx', () => ({ default: () => <div data-testid="app-layout" /> }));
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

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OwnerLayout from '../OwnerLayout.jsx';

async function renderAs(role, segment = 'cafe') {
  h.role = role;
  const axiosMod = await import('../../api/axiosInstance.js');
  axiosMod.default.get.mockResolvedValue({
    data: {
      _id: 'r1',
      name: 'Test Cafe',
      segment,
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

describe('OwnerLayout — role landing matrix (no hooks crash for any role)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  // Roles that land on their own page from /dashboard.
  const REDIRECTS = [
    ['kitchen', '/kitchen'],
    // A cafe has no rooms, so Room service is hidden by segment and the queue
    // would be an empty page. Since the captain now also carries the order
    // links, the POS is the useful landing — same rule as supervisor below.
    ['captain', '/qsr-pos'],
    ['cashier', '/tables'],
    ['accountant', '/reports/pnl'],
    ['supervisor', '/qsr-pos'], // cafe segment → Fast POS; the async-restaurant case that used to crash
  ];

  it.each(REDIRECTS)('%s lands on %s without crashing', async (role, dest) => {
    await renderAs(role);
    const nav = await screen.findByTestId('navigate');
    expect(nav.getAttribute('data-to')).toBe(dest);
  });

  // hasPlanFeature is blanket-mocked true above, so this fixture HAS fastPos and
  // Fast POS stands in for Take order. The landing is read off the sidebar, so
  // it follows. The no-feature case (restro keeps Take order) is covered in
  // navFastPosAnySegment.test.jsx, which does not mock plans.js.
  it('supervisor at a restro with Fast POS lands on it, not the old Take order', async () => {
    await renderAs('supervisor', 'restro');
    const nav = await screen.findByTestId('navigate');
    expect(nav.getAttribute('data-to')).toBe('/qsr-pos');
  });

  it('captain at a restro lands on the room-service queue', async () => {
    // Where rooms actually exist, the queue is still the point of the role and
    // must win over the order links it also now has.
    await renderAs('captain', 'restro');
    const nav = await screen.findByTestId('navigate');
    expect(nav.getAttribute('data-to')).toBe('/captain');
  });

  // Owner + manager stay on the dashboard — the layout must render, not redirect.
  it.each(['owner', 'manager'])('%s stays on the dashboard (renders, no redirect)', async (role) => {
    await renderAs(role);
    expect(await screen.findByTestId('app-layout')).toBeTruthy();
    expect(screen.queryByTestId('navigate')).toBeNull();
  });
});
