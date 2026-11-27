// customer-pwa/src/components/menu/__tests__/categoryIconGrid.test.jsx
// The round-icon category row cut every name at ~8 characters ("Break..."), and
// drew most categories with the same plate emoji. Behind flags.categoryIcons
// (the public menu then sends settings.categoryIcons, possibly empty) it shows
// the FULL name on up to two lines, every tile the same size, with a drawn icon
// the owner picked or one guessed from the name. Flag off: the old row, untouched.
import { render, screen, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import CategoryIconGrid from '../CategoryIconGrid.jsx';
import { guessCategoryIcon, iconKeyFor } from '../categoryIcons.jsx';

const cats = ['Coffee', 'Breakfast', 'Classic Fresh Juice', 'Pizze Artigianali'];
const EMOJI = /\p{Extended_Pictographic}/u;

describe('new row (flags.categoryIcons on)', () => {
  it('shows every name in full, never truncated', () => {
    render(<CategoryIconGrid categoryKeys={cats} activeCategory="All" icons={{}} />);
    for (const c of cats) {
      const label = screen.getByText(c);
      expect(label.className).not.toMatch(/\btruncate\b/);
      expect(label.className).toMatch(/line-clamp-2/);
    }
  });

  it('gives every tile the same width, so long and short names line up', () => {
    render(<CategoryIconGrid categoryKeys={cats} activeCategory="All" icons={{}} />);
    const widths = new Set(screen.getAllByRole('button').map((b) => b.className.match(/\bw-\[\d+px\]/)?.[0]));
    expect(widths.size).toBe(1);
    expect([...widths][0]).toBeTruthy();
  });

  it("draws the owner's pick, else a guess from the name — and no emoji anywhere", () => {
    const { container } = render(
      <CategoryIconGrid categoryKeys={cats} activeCategory="All" icons={{ Breakfast: 'cake' }} hasRecommendations />
    );
    const iconOf = (name) => within(screen.getByRole('button', { name: `Jump to ${name}` })).getByText((_, el) => el?.tagName === 'svg', { selector: 'svg' });
    expect(iconOf('Breakfast').getAttribute('data-icon')).toBe('cake');
    expect(iconOf('Coffee').getAttribute('data-icon')).toBe('coffee');
    expect(iconOf('Pizze Artigianali').getAttribute('data-icon')).toBe('pizza');
    expect(container.textContent).not.toMatch(EMOJI);
  });

  it('an unknown stored icon falls back to the guess', () => {
    expect(iconKeyFor('Coffee', { Coffee: 'rocket' })).toBe('coffee');
  });
});

describe('old row (flag off: no icons from the server)', () => {
  it('is unchanged — emoji and the ~8 character cut', () => {
    render(<CategoryIconGrid categoryKeys={cats} activeCategory="All" />);
    expect(screen.getByText('Breakfast').className).toMatch(/\btruncate\b/);
    expect(screen.getByRole('button', { name: 'Jump to Coffee' }).textContent).toMatch(EMOJI);
  });
});

describe('guessing an icon from a category name', () => {
  it.each([
    ['Cold Coffee', 'coffee'], ['Ice Cream', 'icecream'], ['Cold', 'cold'], ['Tea', 'tea'],
    ['Steak', 'plate'], ['Classic Fresh Juice', 'juice'], ['Drinks', 'juice'],
    ['Pizze Artigianali', 'pizza'], ['Piccole Delizie', 'starters'], ['Signature Shakes', 'shake'],
    ['Fondue Italiana', 'cheese'], ['Sizzlers', 'sizzler'], ['Pastries', 'pastry'],
    ['Desserts', 'cake'], ['Breakfast', 'breakfast'], ['Pasta', 'pasta'], ['Jain', 'plate'],
    ['Sweet Corn Soup', 'soup'], ['Veg Momos', 'dumpling'], ['Main Course', 'curry'],
  ])('%s → %s', (name, icon) => {
    expect(guessCategoryIcon(name)).toBe(icon);
  });
});
