// Allergens + nutrition in the customer app (flags.allergensNutrition — the
// public menu only sends the fields with the flag on, so an item without them
// is exactly what a flag-off store's items look like).
import { render, screen, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { DishInfoLine, DishInfoPanel } from '../DishInfo.jsx';
import { containsLine, allergenLabel } from '../../../utils/dishInfo.js';

const brownie = {
  _id: 'b1', name: 'Brownie',
  allergens: ['milk', 'egg', 'gluten', 'Kiwi'],
  allergenNote: 'Made in a kitchen that handles nuts',
  nutrition: { servingSize: '1 piece', calories: 410, protein: 5.5, sugar: 32 },
};

describe('menu card line', () => {
  it('says what the dish contains and its calories', () => {
    render(<DishInfoLine item={brownie} />);
    expect(screen.getByTestId('dish-info-line').textContent).toBe('Contains milk, egg, gluten, kiwi · 410 kcal');
  });
  it('shows calories alone, or allergens alone', () => {
    const { rerender } = render(<DishInfoLine item={{ nutrition: { calories: 120 } }} />);
    expect(screen.getByTestId('dish-info-line').textContent).toBe('120 kcal');
    rerender(<DishInfoLine item={{ allergens: ['peanut'] }} />);
    expect(screen.getByTestId('dish-info-line').textContent).toBe('Contains peanut');
  });
  it('shows nothing for a dish without the fields (a flag-off store)', () => {
    const { container } = render(<DishInfoLine item={{ name: 'Tea' }} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('dish detail panel', () => {
  it('lists each allergen, the note and every nutrition value given', () => {
    render(<DishInfoPanel item={brownie} />);
    const panel = screen.getByTestId('dish-info-panel');
    for (const l of ['Milk', 'Egg', 'Gluten', 'Kiwi']) expect(within(panel).getByText(l)).toBeTruthy();
    expect(within(panel).getByText('Made in a kitchen that handles nuts')).toBeTruthy();
    expect(within(panel).getByText(/per serving \(1 piece\)/)).toBeTruthy();
    expect(within(panel).getByText('Energy')).toBeTruthy();
    expect(within(panel).getByText('Protein')).toBeTruthy();
    expect(panel.textContent).toContain('5.5');
    // a value the owner left empty is not shown as 0
    expect(within(panel).queryByText('Fat')).toBeNull();
  });
  it('renders nothing for a dish without the fields', () => {
    const { container } = render(<DishInfoPanel item={{ name: 'Tea', nutrition: {} }} />);
    expect(container.innerHTML).toBe('');
  });
});

it('labels the standard keys and keeps other values as written', () => {
  expect(allergenLabel('crustacean')).toBe('Shellfish');
  expect(allergenLabel('treenut')).toBe('Tree nuts');
  expect(allergenLabel('Kiwi')).toBe('Kiwi');
  expect(containsLine([])).toBe('');
});
