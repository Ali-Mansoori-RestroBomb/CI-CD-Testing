/**
 * The `/daily-stock` route gate (whole-slice review, Finding 1).
 *
 * `InventoryV2Gate` alone was wrapping the whole route, so its plan-refusal
 * and null-while-loading branches leaked onto the LEGACY path too — a path
 * that, before this slice, carried neither gate (it rendered
 * `InventoryRouteGate` directly, same as `/inventory` itself). That
 * regression is reachable with both dark flags off, i.e. by every live
 * outlet today.
 *
 * Assertions:
 *   1. Flags off + plan lacks `inventory` → legacy, NOT the plan-refusal
 *      notice (the live-outlet case Finding 1 is about)
 *   2. Restaurant still loading (null) → nothing renders — neither legacy
 *      nor v2. This replaces an earlier version of this case that asserted
 *      legacy rendered immediately on a null restaurant: that was itself the
 *      regression a later re-review caught. On the real `/daily-stock` call
 *      site `legacy` is `InventoryRouteGate`, which with no `?tab` redirects
 *      to `/owner/inventory?tab=daily-stock` — and `restaurant` starts null
 *      on every hard load (refresh, bookmark, direct hit), so rendering
 *      `legacy` here redirected a fully-flagged outlet away before its flags
 *      ever arrived. See DailyStockGate.jsx's own comment for the fix.
 *   3. inventoryV2 on, dailyRegisterV2 off, plan lacks `inventory` → legacy
 *      (the dark-ship case survives even when the plan check would also
 *      have refused)
 *   4. Both flags on but plan lacks `inventory` → the v2 branch's OWN plan
 *      check still applies (InventoryV2Gate's existing behaviour is not
 *      bypassed, only kept off the legacy branch)
 *   5. Both flags on and plan has `inventory` → v2
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let mockRestaurant = null;
const mockRefetch = vi.fn();
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
  useRefetchRestaurant: () => mockRefetch,
}));

import DailyStockGate from '../DailyStockGate.jsx';

const V2 = <div>V2 SCREEN</div>;
const LEGACY = <div>LEGACY SCREEN</div>;

const withPlan = (over = {}) => ({
  _id: 'rest-1',
  plan: { tier: 'growth', isActive: true },
  flags: {},
  ...over,
});

beforeEach(() => { mockRestaurant = null; mockRefetch.mockClear(); });

describe('DailyStockGate', () => {
  it('renders legacy, not the plan-refusal notice, for an outlet without the inventory plan feature (both flags off) — Finding 1', () => {
    mockRestaurant = withPlan({ plan: { tier: 'starter', isActive: true }, flags: {} });
    render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByText(/not included in your plan/i)).not.toBeInTheDocument();
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
  });

  it('renders nothing — no legacy, no redirect — while the restaurant is still loading (regression: a hard load must not redirect before flags are known)', () => {
    mockRestaurant = null;
    const { container } = render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(container.textContent).toBe('');
  });

  it('renders legacy when inventoryV2 is on but dailyRegisterV2 is off, even for an out-of-plan outlet', () => {
    mockRestaurant = withPlan({
      plan: { tier: 'starter', isActive: true },
      flags: { inventoryV2: true },
    });
    render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
    expect(screen.queryByText(/not included in your plan/i)).not.toBeInTheDocument();
  });

  it('still applies the plan check on the v2 branch once both flags are on — InventoryV2Gate is not bypassed, only kept off legacy', () => {
    mockRestaurant = withPlan({
      plan: { tier: 'starter', isActive: true },
      flags: { inventoryV2: true, dailyRegisterV2: true },
    });
    render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText(/not included in your plan/i)).toBeInTheDocument();
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  });

  it('renders v2 once both flags are on and the plan includes inventory', () => {
    mockRestaurant = withPlan({ flags: { inventoryV2: true, dailyRegisterV2: true } });
    render(<DailyStockGate v2={V2} legacy={LEGACY} alsoRequiresFlag="dailyRegisterV2" />);
    expect(screen.getByText('V2 SCREEN')).toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  });
});
