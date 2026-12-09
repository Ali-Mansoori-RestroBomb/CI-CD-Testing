import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import LinkedDishesCell from '../LinkedDishesCell.jsx';

/**
 * The cell used to print `{maxServable} svg` — the literal three letters — so an
 * operator read "4 svg" where the number's only unit was meant to be servings. It
 * is the one abbreviation on the page and it abbreviates the word that makes the
 * number mean anything. These assert on what the screen actually says.
 */
describe('LinkedDishesCell', () => {
  const dish = (over = {}) => ({
    menuItemId: 'm1', name: 'Biryani', isAvailable: true, maxServable: 4, ...over,
  });

  it('names the unit instead of abbreviating it to nothing', () => {
    render(<LinkedDishesCell dishes={[dish()]} />);
    expect(screen.getByText(/4 servings/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bsvg\b/);
  });

  it('says "serving" for one, not "1 servings"', () => {
    render(<LinkedDishesCell dishes={[dish({ maxServable: 1 })]} />);
    expect(document.body.textContent).toMatch(/1 serving(?!s)/);
  });

  it('keeps the size qualifier, because the count is of the BEST size still cookable', () => {
    // "4" on a Biryani with 260 g of rice left is four Halves or two Fulls. Without
    // the size the operator reading it as Fulls is two short.
    render(<LinkedDishesCell dishes={[dish({ maxServableVariant: 'Half' })]} />);
    expect(document.body.textContent).toMatch(/4 servings.*Half/);
  });

  it('a sold-out dish says so with an icon, never an emoji', () => {
    const { container } = render(
      <LinkedDishesCell dishes={[dish({ isAvailable: false })]} />,
    );
    expect(screen.getByText('sold out')).toBeTruthy();
    expect(container.querySelector('svg')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/[⏸⏹]/);
  });

  it('an untracked dish shows a dash rather than a bare number', () => {
    render(<LinkedDishesCell dishes={[dish({ maxServable: null })]} />);
    expect(document.body.textContent).toMatch(/—/);
    expect(document.body.textContent).not.toMatch(/servings?/);
  });
});
