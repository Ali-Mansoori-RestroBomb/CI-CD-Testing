/**
 * Reported: a cashier's "Cash Register" and "Redeem rewards" links did nothing.
 *
 * The role-landing guard carried a hand-written allow-list — for a cashier just
 * /tables, /table-map and /expenses — while the nav offered them Cash Register
 * and Redeem rewards as well. Clicking either bounced instantly back to /tables,
 * so both read as dead buttons. Supervisors had the same dead Redeem link.
 *
 * The allow-list is now derived from the sidebar the role actually gets, so the
 * two cannot drift apart again. These tests hold that line.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ role: 'cashier', pathname: '/tables' }));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useLocation: () => ({ pathname: h.pathname }),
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
  // SlingBubble reads the store for the Chotu face (voice-engine #214).
  useRestaurant: () => null,
  useRefetchRestaurant: () => () => {},
}));
vi.mock('../../config/plans.js', () => ({
  hasPlanFeature: () => true,
  getSegmentPlanName: () => 'Growth',
}));
vi.mock('../../utils/labels.js', () => ({ getLabels: () => ({}) }));

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OwnerLayout, { buildSidebarGroups } from '../OwnerLayout.jsx';

async function renderAt(role, pathname, segment = 'restro') {
  h.role = role;
  h.pathname = pathname;
  const axiosMod = await import('../../api/axiosInstance.js');
  axiosMod.default.get.mockResolvedValue({
    data: {
      _id: 'r1',
      name: 'Test Store',
      segment,
      plan: { tier: 'Growth', isActive: true, currentPeriodEndsAt: null },
      settings: { printerType: 'agent' },
    },
  });
  render(
    <MemoryRouter initialEntries={[pathname]}>
      <OwnerLayout />
    </MemoryRouter>
  );
  // The guard only runs once `restaurant` has arrived.
  await screen.findByTestId(/app-layout|navigate/);
}

/** Where the layout sent them, or null if it let them stay. */
const redirectedTo = () => screen.queryByTestId('navigate')?.getAttribute('data-to') ?? null;

beforeEach(() => { vi.clearAllMocks(); });

describe('a cashier reaches every page their sidebar offers', () => {
  it('opens Cash Register instead of bouncing to /tables', async () => {
    await renderAt('cashier', '/cash-register');
    expect(redirectedTo()).toBeNull();
  });

  it('opens Redeem rewards instead of bouncing to /tables', async () => {
    await renderAt('cashier', '/marketing-kit/redeem');
    expect(redirectedTo()).toBeNull();
  });

  it.each(['/tables', '/table-map', '/expenses'])('still opens %s', async (p) => {
    await renderAt('cashier', p);
    expect(redirectedTo()).toBeNull();
  });
});

describe('a supervisor reaches every page their sidebar offers', () => {
  it('opens Redeem rewards', async () => {
    await renderAt('supervisor', '/marketing-kit/redeem');
    expect(redirectedTo()).toBeNull();
  });

  it.each(['/orders', '/kitchen', '/qsr-pos'])('still opens %s', async (p) => {
    await renderAt('supervisor', p);
    expect(redirectedTo()).toBeNull();
  });
});

describe('the pin still holds', () => {
  it('keeps a cashier off the owner dashboard', async () => {
    await renderAt('cashier', '/dashboard');
    expect(redirectedTo()).toBe('/tables');
  });

  it('keeps a cashier out of the menu editor', async () => {
    await renderAt('cashier', '/menu');
    expect(redirectedTo()).toBe('/tables');
  });

  it('keeps a supervisor off the owner dashboard', async () => {
    await renderAt('supervisor', '/dashboard');
    // hasPlanFeature is blanket-mocked true in this file, so the fixture has
    // Fast POS and it stands in for Take order — landing follows the nav.
    expect(redirectedTo()).toBe('/qsr-pos');
  });

  it('sends a supervisor at a cafe to Fast POS', async () => {
    await renderAt('supervisor', '/dashboard', 'cafe');
    expect(redirectedTo()).toBe('/qsr-pos');
  });

  it('keeps kitchen on the KDS', async () => {
    await renderAt('kitchen', '/dashboard');
    expect(redirectedTo()).toBe('/kitchen');
  });
});

// Roles gained and lost surfaces once the nav was reconciled with what the
// server actually permits. Payments is requireOwner (/me/payment-config), so a
// manager was only ever being offered a 403.
describe('what each role is offered', () => {
  const linksFor = async (role, path = '/dashboard') => {
    await renderAt(role, path);
    return redirectedTo();
  };

  it('lets a cashier open Fast POS', async () => {
    expect(await linksFor('cashier', '/qsr-pos')).toBeNull();
  });

  it('lets a cashier open Inventory', async () => {
    expect(await linksFor('cashier', '/inventory')).toBeNull();
  });

  it('lets a supervisor open the Cash Register', async () => {
    expect(await linksFor('supervisor', '/cash-register')).toBeNull();
  });

  it('lets a supervisor open Expenses', async () => {
    expect(await linksFor('supervisor', '/expenses')).toBeNull();
  });

  // Managers are not pinned to one corner, so they go through the effect-based
  // bounce rather than <Navigate>. The sidebar is the thing to assert on.
  it('no longer offers a manager Payments', () => {
    const restaurant = { _id: 'r1', segment: 'restro', plan: { tier: 'growth', isActive: true }, settings: {} };
    const paths = (role) => buildSidebarGroups(restaurant, role).flatMap((g) => g.links.map((l) => l.to));
    expect(paths('manager')).not.toContain('/payments');
    expect(paths('owner')).toContain('/payments');
  });

  it('offers the new surfaces in the sidebar too, not just the guard', () => {
    const restaurant = { _id: 'r1', segment: 'restro', plan: { tier: 'growth', isActive: true }, settings: {} };
    const paths = (role) => buildSidebarGroups(restaurant, role).flatMap((g) => g.links.map((l) => l.to));
    expect(paths('cashier')).toEqual(expect.arrayContaining(['/qsr-pos', '/inventory']));
    expect(paths('supervisor')).toEqual(expect.arrayContaining(['/cash-register', '/expenses']));
  });
});
