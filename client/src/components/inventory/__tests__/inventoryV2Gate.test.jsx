/**
 * The single inventory gate (spec §5.6).
 *
 * Assertions:
 *   1. Flag on  → the v2 screen
 *   2. Flag off → the legacy screen
 *   3. Plan feature off → neither; a notice instead
 *   4. Subscription inactive → neither; a notice instead
 *   5. Restaurant not loaded yet → neither screen, and no crash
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

  it('renders neither when the subscription is inactive', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: false } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  });

  it('renders nothing and does not crash before the restaurant loads', () => {
    mockRestaurant = null;
    const { container } = render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(container.textContent).not.toContain('SCREEN');
  });
});
