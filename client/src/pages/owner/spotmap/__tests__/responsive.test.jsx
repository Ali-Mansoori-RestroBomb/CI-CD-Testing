// client/src/pages/owner/spotmap/__tests__/responsive.test.jsx
// E9 — Structural responsive guard for Fast POS components.
// These are class-presence assertions: if the responsive Tailwind classes are
// present on the right DOM nodes the layout intent is correct.  We do NOT test
// actual pixel layout (that's a browser concern).

import { render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })) },
}));

import OrderScreen from '../OrderScreen.jsx';
import SpotGrid from '../SpotGrid.jsx';

/* ── helpers ── */
function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={[{ _id: 'm1', name: 'Latte', price: 150, category: 'Coffee' }]}
      favorites={[]}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={{ tableId: 't1', label: 'Spot 1' }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

/* ── OrderScreen responsive classes ── */
describe('OrderScreen – responsive layout guards', () => {
  it('item grid has a responsive grid-cols class (2 cols on narrow, 4 on md+ with left rail)', () => {
    const { container } = renderOS();
    // Must carry BOTH grid-cols-2 and md:grid-cols-4
    // (left rail reclaims ~200px so 4-up fits comfortably on md+)
    const grid = container.querySelector('[data-testid="item-pane"] .grid');
    expect(grid).toBeTruthy();
    const cls = grid.className;
    // narrow: 2 columns
    expect(cls).toMatch(/grid-cols-2/);
    // wider: 4 columns (md: prefix)
    expect(cls).toMatch(/md:grid-cols-4/);
  });

  it('cart sidebar is hidden on narrow and visible on wide screens', () => {
    const { container } = renderOS();
    // The cart sidebar wrapper must carry a "hidden" class for narrow
    // AND a "flex" (or "block") reveal class for a wider breakpoint.
    // We look for the element that has both "hidden" and an "md:flex" / "lg:flex" class.
    const cartSidebar = container.querySelector('[data-testid="cart-sidebar"]');
    expect(cartSidebar).toBeTruthy();
    const cls = cartSidebar.className;
    expect(cls).toContain('hidden');
    expect(cls).toMatch(/(?:md|lg):flex/);
  });

  it('sticky cart footer trigger is visible on narrow, hidden on wide', () => {
    const { container } = renderOS();
    // The sticky narrow footer/trigger must have "md:hidden" or "lg:hidden"
    const footerTrigger = container.querySelector('[data-testid="cart-footer-trigger"]');
    expect(footerTrigger).toBeTruthy();
    const cls = footerTrigger.className;
    expect(cls).toMatch(/(?:md|lg):hidden/);
  });

  it('main layout wrapper does not have a fixed pixel width that could cause overflow', () => {
    const { container } = renderOS();
    // The root wrapper must not carry a "w-[…px]" fixed-width class
    const root = container.firstElementChild;
    expect(root).toBeTruthy();
    expect(root.className).not.toMatch(/\bw-\[\d+px\]/);
  });

  it('left pane (item area) does not have a fixed pixel width', () => {
    const { container } = renderOS();
    // The flex left pane should use flex-* utility, not a fixed w-[Npx]
    const leftPane = container.querySelector('[data-testid="item-pane"]');
    expect(leftPane).toBeTruthy();
    expect(leftPane.className).not.toMatch(/\bw-\[\d+px\]/);
  });
});

/* ── SpotGrid responsive classes ── */
describe('SpotGrid – responsive grid columns', () => {
  const tables = [
    { tableId: 't1', tableNumber: 1, status: 'free' },
    { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 100 },
  ];

  it('spot tile grid has a responsive column class', () => {
    const { container } = render(
      <SpotGrid
        tables={tables}
        parkedCount={0}
        onTapSpot={() => {}}
        onAddSpot={() => {}}
        onOpenParked={() => {}}
      />
    );
    const grid = container.querySelector('.grid');
    expect(grid).toBeTruthy();
    // Should have at least one breakpoint-prefixed grid-cols class
    // e.g. sm:grid-cols-4, md:grid-cols-6, etc.
    expect(grid.className).toMatch(/(?:sm|md|lg):grid-cols-\d+/);
  });
});
