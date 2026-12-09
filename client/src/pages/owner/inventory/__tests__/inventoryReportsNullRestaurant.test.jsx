/**
 * BUG-018 (bug tracker): Inventory's Stock Report page rendering issue —
 * "The page is not rendered again after reloading and giving the message of
 * 'Something went wrong. Please refresh.'"
 *
 * Root cause: `useRestaurant()` (context/RestaurantContext.jsx) returns
 * `null` on the render BEFORE the restaurant has loaded — every OTHER page
 * that reads it does `const restaurant = useRestaurant(); restaurant?._id`,
 * but InventoryReports.jsx destructured it directly:
 * `const { _id: restaurantId } = useRestaurant();`. Destructuring `null`
 * throws ("Cannot destructure property '_id' of 'null'"), which the app's
 * top-level Sentry error boundary catches and renders as the generic
 * "Something went wrong. Please refresh." — on a hard reload this is the
 * FIRST render, before restaurant data has ever arrived, so it crashed
 * every time; a client-side navigation into the page usually found the
 * context already populated, which is why it read as intermittent.
 *
 * This is the render path the existing inventoryReports.test.jsx suite never
 * exercises — its useRestaurant mock always returns a fully-formed object.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn(() => new Promise(() => {})) }));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: mockGet, post: vi.fn(), patch: vi.fn() },
}));

// The real hook's actual return value before the restaurant has loaded —
// see context/RestaurantContext.jsx's `ctx?.restaurant ?? null`.
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => null,
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}));

import InventoryReports from '../InventoryReports.jsx';

describe('InventoryReports — first render before the restaurant has loaded', () => {
  it('does not throw when useRestaurant() is still null (the reload case)', () => {
    expect(() => render(<InventoryReports />)).not.toThrow();
  });

  it('renders the page shell rather than crashing', () => {
    render(<InventoryReports />);
    expect(screen.getByText('Stock Report')).toBeInTheDocument();
  });

  it('does not fetch the report until a restaurant id exists', () => {
    render(<InventoryReports />);
    expect(mockGet).not.toHaveBeenCalled();
  });
});
