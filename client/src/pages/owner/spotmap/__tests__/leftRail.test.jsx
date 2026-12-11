// client/src/pages/owner/spotmap/__tests__/leftRail.test.jsx
// TDD: Task 1 — Left category rail + compact customer header
// Verifies:
//   • data-testid="category-rail" is present with hidden md:flex classes
//   • Faves (count) + All (count) pinned at top of rail
//   • One row per menu category with a colour square and item count
//   • Tapping a category row selects it (aria-pressed) and filters the grid
//   • Active row has bg-blue-50 class
//   • Header customer inputs (data-testid="header-customer-inputs") present
//     when captureCustomer is true, absent when false

import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => <svg data-testid="upi-qr" />,
}));

import OrderScreen from '../OrderScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true },
  { _id: 'm2', name: 'Burger', price: 250, category: 'Food', isVeg: false },
  { _id: 'm3', name: 'Latte', price: 160, category: 'Coffee', isVeg: true },
];
const favorites = [menu[0]]; // 1 favourite
const categoryColors = { Coffee: '#ef4444', Food: '#3b82f6' };

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={menu}
      favorites={favorites}
      categoryColors={categoryColors}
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

/* ── Rail presence ── */
describe('Left category rail — presence and responsive classes', () => {
  it('renders the category-rail element', () => {
    const { container } = renderOS();
    expect(container.querySelector('[data-testid="category-rail"]')).toBeTruthy();
  });

  it('rail is hidden on narrow and shows as flex on md+', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    expect(rail.className).toContain('hidden');
    expect(rail.className).toMatch(/md:flex/);
  });
});

/* ── Faves + All pinned buttons ── */
describe('Left category rail — Faves and All pinned buttons', () => {
  it('rail contains a Faves button with favorites count', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    // Faves button — text includes "Faves" and shows count (1 favourite)
    const favesBtn = buttons.find((b) => b.textContent.includes('Faves'));
    expect(favesBtn).toBeTruthy();
    expect(favesBtn.textContent).toMatch(/1/);
  });

  it('rail contains an All button with total menu count', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    // All button — identified by aria-label; count "3" must appear in its text
    const allBtn = buttons.find((b) => b.getAttribute('aria-label') === 'All');
    expect(allBtn).toBeTruthy();
    expect(allBtn.textContent).toMatch(/3/);
  });

  it('Faves button count is in a separate child <span>', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    const favesBtn = buttons.find((b) => b.textContent.includes('Faves'));
    // Count must be in a child span, not concatenated directly into the label text node
    const countSpan = Array.from(favesBtn.querySelectorAll('span')).find(
      (s) => /^\d+$/.test(s.textContent.trim())
    );
    expect(countSpan).toBeTruthy();
    expect(countSpan.textContent.trim()).toBe('1');
  });

  it('All button count is in a separate child <span>', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    const allBtn = buttons.find((b) => b.getAttribute('aria-label') === 'All');
    const countSpan = Array.from(allBtn.querySelectorAll('span')).find(
      (s) => /^\d+$/.test(s.textContent.trim())
    );
    expect(countSpan).toBeTruthy();
    expect(countSpan.textContent.trim()).toBe('3');
  });
});

/* ── Category rows ── */
describe('Left category rail — category rows with colour + count', () => {
  it('renders one row per menu category', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    const coffeeBtn = buttons.find((b) => b.textContent.includes('Coffee'));
    const foodBtn = buttons.find((b) => b.textContent.includes('Food'));
    expect(coffeeBtn).toBeTruthy();
    expect(foodBtn).toBeTruthy();
  });

  it('Coffee row shows item count of 2', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const coffeeBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Coffee')
    );
    // Coffee has 2 items (Cappuccino + Latte)
    expect(coffeeBtn.textContent).toMatch(/2/);
  });

  it('Food row shows item count of 1', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const foodBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Food')
    );
    // Food has 1 item (Burger)
    expect(foodBtn.textContent).toMatch(/1/);
  });

  it('Coffee row carries the categoryColor (#ef4444) in its HTML', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    expect(rail.innerHTML).toContain('#ef4444');
  });
});

/* ── Selection / active state ── */
describe('Left category rail — tap selects category and filters grid', () => {
  it('clicking a category row sets aria-pressed=true on that row', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const foodBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Food')
    );
    fireEvent.click(foodBtn);
    expect(foodBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('active category row has bg-blue-50 styling class', () => {
    const { container } = renderOS();
    const rail = container.querySelector('[data-testid="category-rail"]');
    const coffeeBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Coffee')
    );
    fireEvent.click(coffeeBtn);
    expect(coffeeBtn.className).toContain('bg-blue-50');
  });

  it('clicking Food in the rail shows Burger and hides Cappuccino in the item grid', () => {
    renderOS();
    // The rail is in the DOM (CSS-hidden on narrow, visible md+)
    // We can still interact with it in jsdom
    const rail = document.querySelector('[data-testid="category-rail"]');
    const foodBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Food')
    );
    fireEvent.click(foodBtn);
    // Grid must show Burger (Food category)
    expect(screen.getByText('Burger')).toBeTruthy();
    // Cappuccino (Coffee category) must not appear in the grid
    expect(screen.queryByText('Cappuccino')).toBeNull();
  });

  it('clicking All in the rail shows all menu items', () => {
    renderOS();
    const rail = document.querySelector('[data-testid="category-rail"]');
    const allBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label') === 'All'
    );
    fireEvent.click(allBtn);
    expect(screen.getByText('Cappuccino')).toBeTruthy();
    expect(screen.getByText('Burger')).toBeTruthy();
    expect(screen.getByText('Latte')).toBeTruthy();
  });
});

/* ── Customer inputs in header ── */
describe('Customer inputs in header (md+)', () => {
  it('renders header-customer-inputs when captureCustomer is true (default)', () => {
    const { container } = renderOS();
    const headerInputs = container.querySelector('[data-testid="header-customer-inputs"]');
    expect(headerInputs).toBeTruthy();
  });

  it('header-customer-inputs is hidden on narrow and visible on md+', () => {
    const { container } = renderOS();
    const headerInputs = container.querySelector('[data-testid="header-customer-inputs"]');
    expect(headerInputs.className).toContain('hidden');
    expect(headerInputs.className).toMatch(/md:flex/);
  });

  it('header-customer-inputs contains a name and a phone input', () => {
    const { container } = renderOS();
    const headerInputs = container.querySelector('[data-testid="header-customer-inputs"]');
    const inputs = headerInputs.querySelectorAll('input');
    expect(inputs.length).toBe(2);
  });

  it('does not render header-customer-inputs when captureCustomer is false', () => {
    const { container } = renderOS({
      restaurant: { settings: { fastPos: { captureCustomer: false } } },
    });
    expect(container.querySelector('[data-testid="header-customer-inputs"]')).toBeNull();
  });
});

/* ── Grid auto-fills columns to the available width (never crops) ── */
describe('Item grid auto-fills columns', () => {
  it('item grid uses an auto-fill minmax grid (adapts column count, no overflow)', () => {
    const { container } = renderOS();
    const grid = container.querySelector('[data-testid="item-pane"] .grid');
    expect(grid).toBeTruthy();
    expect(grid.className).toMatch(/auto-fill/);
    expect(grid.className).toMatch(/minmax\(140px/);
  });
});

/* ── Mobile fallback: horizontal chip row still in DOM ── */
describe('Mobile fallback — horizontal chip row still present in DOM', () => {
  it('overflow-x-auto chip wrapper still exists for narrow layout', () => {
    const { container } = renderOS();
    expect(container.querySelector('.overflow-x-auto')).toBeTruthy();
  });

  it('mobile chip All button is accessible via data-testid="chip-all"', () => {
    renderOS();
    // After the count-split fix the rail All button has an inner <span>All</span>
    // which would collide with getByText('All'). Tests now use data-testid="chip-all"
    // to target the mobile chip button unambiguously.
    const chip = screen.getByTestId('chip-all');
    expect(chip).toBeTruthy();
    expect(chip.textContent).toBe('All');
  });
});
