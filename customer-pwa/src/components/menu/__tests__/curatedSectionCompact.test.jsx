// CuratedSection under flags.compactMenuRows.
// Same move as the menu rows: the Add button stops costing its own row and rides
// on the photo, and the card narrows so a third card peeks in — the affordance
// that tells a phone user the rail scrolls.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import CuratedSection from '../CuratedSection.jsx';

const ITEMS = [
  { _id: 'c1', name: 'Cappuccino', price: 180, imageUrl: 'http://x/1.jpg', orderCount: 12, avgRating: 4.3 },
  { _id: 'c2', name: 'Mocha', price: 220, imageUrl: 'http://x/2.jpg', orderCount: 0, avgRating: 4.1 },
];

const renderSection = (props) =>
  render(
    <CuratedSection
      items={ITEMS}
      getEffectivePrice={(i) => i.price}
      onAddToCart={vi.fn()}
      {...props}
    />
  );

describe('CuratedSection — compact', () => {
  it('narrows the card from 180px to 140px so a third card peeks in', () => {
    const { container } = renderSection({ compact: true });
    const card = container.querySelector('[data-testid="curated-card"]');
    expect(card.className).toContain('w-[140px]');
  });

  it('keeps the 180px card when not compact', () => {
    const { container } = renderSection({ compact: false });
    const card = container.querySelector('[data-testid="curated-card"]');
    expect(card.className).toContain('w-[180px]');
  });

  it('puts the Add button on the photo instead of below the price', () => {
    const { container } = renderSection({ compact: true });
    const media = container.querySelector('[data-testid="curated-media"]');
    expect(media.querySelector('button')).toBeTruthy();
  });

  it('keeps the Add button below the content when not compact', () => {
    const { container } = renderSection({ compact: false });
    const media = container.querySelector('[data-testid="curated-media"]');
    expect(media.querySelector('button')).toBeNull();
    expect(container.querySelector('button')).toBeTruthy();
  });

  it('still adds the dish to the cart from the compact card', () => {
    const onAddToCart = vi.fn();
    renderSection({ compact: true, onAddToCart });

    fireEvent.click(screen.getAllByRole('button', { name: /add/i })[0]);

    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(onAddToCart.mock.calls[0][0]).toMatchObject({ _id: 'c1', name: 'Cappuccino', price: 180 });
    expect(onAddToCart.mock.calls[0][1]).toBe(1);
  });

  it('keeps the badges — they are why a curated card beats a plain row', () => {
    renderSection({ compact: true });
    expect(screen.getByText('Bestseller')).toBeTruthy();
    expect(screen.getByText(/4\.3/)).toBeTruthy();
    expect(screen.getByText(/12 today/)).toBeTruthy();
  });

  it('still shows the price on the compact card', () => {
    renderSection({ compact: true });
    expect(screen.getByText('₹180')).toBeTruthy();
  });

  it('renders nothing when there are no curated items, compact or not', () => {
    const { container } = render(<CuratedSection items={[]} compact onAddToCart={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});
