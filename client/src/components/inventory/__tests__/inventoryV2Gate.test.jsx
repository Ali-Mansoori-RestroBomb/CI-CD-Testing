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
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let mockRestaurant = null;
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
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

beforeEach(() => { mockRestaurant = null; });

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
});
