/**
 * The single inventory gate (spec §5.6).
 *
 * Assertions:
 *   1. Flag on  → the v2 screen
 *   2. Flag off → the legacy screen
 *   3. Plan feature off → neither; a notice instead
 *   4. Subscription actually expired (currentPeriodEndsAt in the past) → neither; a notice instead
 *   5. currentPeriodEndsAt absent → not expired, screen renders
 *   6. currentPeriodEndsAt in the future → not expired, screen renders
 *   7. plan.isActive === false with no currentPeriodEndsAt → NOT expired (matches
 *      requireActivePlan / OwnerLayout, which both ignore `isActive` and key off
 *      currentPeriodEndsAt alone) — screen renders
 *   8. A featureOverrides.inventory === true override on a tier that doesn't
 *      include `inventory` still grants access (cafe_growth / cloud_growth / cloud_pro shape)
 *   9. A restaurant with no `plan` key at all denies without throwing
 *   10. Restaurant not loaded yet → neither screen, and no crash
 *   11. Restaurant still null after the grace window → a retry state, not a
 *       permanent blank page (Finding 7, whole-branch review); Retry calls
 *       refetchRestaurant()
 *   12. `alsoRequiresFlag` set, flag on but the extra flag absent → legacy
 *       (the dark-ship case: an outlet already on v2 for everything else
 *       must still get the legacy screen for a route gated on a second,
 *       not-yet-flipped flag — task 11 review, Finding A)
 *   13. `alsoRequiresFlag` set and the extra flag also true → v2 (the mirror
 *       of 12, proving the prop actually gates rather than always falling
 *       through to legacy)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

let mockRestaurant = null;
const mockRefetch = vi.fn();
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
  useRefetchRestaurant: () => mockRefetch,
}));

import InventoryV2Gate from '../InventoryV2Gate.jsx';

const V2 = <div>V2 SCREEN</div>;
const LEGACY = <div>LEGACY SCREEN</div>;

const withPlan = (over = {}) => ({
  _id: 'rest-1',
  plan: { tier: 'growth', isActive: true },
  flags: {},
  ...over,
});

const PAST = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

beforeEach(() => { mockRestaurant = null; mockRefetch.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('InventoryV2Gate', () => {
  it('renders the v2 screen when the flag is on', () => {
    mockRestaurant = withPlan({ flags: { inventoryV2: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('V2 SCREEN')).toBeInTheDocument();
  });

  it('renders the legacy screen when the flag is off', () => {
    mockRestaurant = withPlan();
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
  });

  it('renders neither when the plan lacks the inventory feature', () => {
    mockRestaurant = withPlan({ plan: { tier: 'starter', isActive: true }, flags: { inventoryV2: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
    expect(screen.getByText(/not included in your plan/i)).toBeInTheDocument();
  });

  it('renders neither when the subscription has actually expired (currentPeriodEndsAt in the past)', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: true, currentPeriodEndsAt: PAST } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
    expect(screen.getByText(/not included in your plan/i)).toBeInTheDocument();
  });

  it('renders the screen when currentPeriodEndsAt is absent (not expired)', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
  });

  it('renders the screen when currentPeriodEndsAt is in the future (not expired)', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: true, currentPeriodEndsAt: FUTURE } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
  });

  it('renders the screen when plan.isActive is false but currentPeriodEndsAt is unset — matches requireActivePlan/OwnerLayout, which key off currentPeriodEndsAt alone', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: false } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByText(/not included in your plan/i)).not.toBeInTheDocument();
  });

  it('renders the screen when a featureOverrides.inventory=true override grants access on a tier that otherwise lacks it (cafe_growth/cloud_growth/cloud_pro shape)', () => {
    mockRestaurant = withPlan({
      plan: { tier: 'custom', isActive: true, featureOverrides: { inventory: true } },
    });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByText(/not included in your plan/i)).not.toBeInTheDocument();
  });

  it('renders neither, without throwing, when the restaurant has no plan key at all', () => {
    mockRestaurant = { _id: 'rest-1', flags: {} };
    expect(() => render(<InventoryV2Gate v2={V2} legacy={LEGACY} />)).not.toThrow();
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
    expect(screen.getByText(/not included in your plan/i)).toBeInTheDocument();
  });

  it('renders nothing and does not crash before the restaurant loads', () => {
    mockRestaurant = null;
    const { container } = render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(container.textContent).not.toContain('SCREEN');
  });

  it('stays blank well within the grace window, then shows a retry state if the restaurant never arrives', () => {
    vi.useFakeTimers();
    mockRestaurant = null;
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);

    // Still within the grace window — must not flash a retry state on an
    // ordinary load that just hasn't resolved yet.
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();

    // Past the grace window with the restaurant still null — this is the
    // Finding 7 case: OwnerLayout's refetchRestaurant() swallows its error,
    // so a genuine failure otherwise leaves this permanently blank.
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByText(/could not load/i)).toBeInTheDocument();
  });

  it('retry calls refetchRestaurant and re-arms the grace window', () => {
    vi.useFakeTimers();
    mockRestaurant = null;
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);

    // Still null (the retry hasn't resolved yet, from this component's point
    // of view) — the retry state must not still be showing immediately after
    // the click; it only reappears after another full grace window.
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('a restaurant arriving during the grace window renders its screen normally, with no retry flash', () => {
    vi.useFakeTimers();
    mockRestaurant = null;
    const { rerender } = render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    act(() => { vi.advanceTimersByTime(3000); });

    mockRestaurant = withPlan();
    rerender(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();

    // The window that was armed for the old (null) state must not fire late
    // and clobber the now-loaded screen.
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
  });

  // Task 11 review, Finding A: the register ships dark on top of
  // flags.inventoryV2 itself. Nothing previously exercised
  // `alsoRequiresFlag` through the gate — the only two spots in the client
  // suite mentioning dailyRegisterV2 mock useRestaurant directly on the
  // screen and bypass this component entirely, and routeWiring.test.jsx
  // renders screens directly and never touches the /daily-stock route. This
  // pair closes that gap.
  it('with alsoRequiresFlag set, renders legacy when the base flag is on but the extra flag is not — the dark-ship case', () => {
    mockRestaurant = withPlan({ flags: { inventoryV2: true } }); // no dailyRegisterV2
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
  });

  it('with alsoRequiresFlag set, renders v2 once both flags are on', () => {
    mockRestaurant = withPlan({ flags: { inventoryV2: true, dailyRegisterV2: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText('V2 SCREEN')).toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  });
});
