// customer-pwa/src/components/menu/__tests__/curatedSectionViewDetails.test.jsx
// The "Curated for you" strip showed a photo, a truncated name and a price, and
// the only thing a customer could tap was ADD. No description, no way into the
// item — they had to add a dish to find out what it was. The main menu list got
// "View details" in #309; the strip did not. Now the photo, the name and a
// "View details" link all open the same detail sheet.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import CuratedSection from '../CuratedSection.jsx';

const item = { _id: 'm1', name: 'Sizzling Brownie', price: 240, imageUrl: 'https://x/b.jpg', orderCount: 0 };

function setup(props = {}) {
  const onAddToCart = vi.fn();
  const onViewDetail = vi.fn();
  render(<CuratedSection items={[item]} onAddToCart={onAddToCart} onViewDetail={onViewDetail} {...props} />);
  return { onAddToCart, onViewDetail };
}

describe.each([false, true])('Curated for you — compact=%s', (compact) => {
  it('"View details" opens the sheet for that dish', () => {
    const { onViewDetail } = setup({ compact });
    fireEvent.click(screen.getByRole('button', { name: /view details/i }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('tapping the name opens the sheet', () => {
    const { onViewDetail } = setup({ compact });
    fireEvent.click(screen.getByRole('button', { name: /^Sizzling Brownie$/ }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('tapping the photo opens the sheet', () => {
    const { onViewDetail } = setup({ compact });
    fireEvent.click(screen.getByRole('button', { name: /see details of sizzling brownie/i }));
    expect(onViewDetail).toHaveBeenCalledWith(item);
  });

  it('ADD still adds — and does not also open the sheet', () => {
    const { onAddToCart, onViewDetail } = setup({ compact });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    expect(onAddToCart).toHaveBeenCalledTimes(1);
    expect(onViewDetail).not.toHaveBeenCalled();
  });
});

it('without onViewDetail there is no link and the name stays plain text', () => {
  render(<CuratedSection items={[item]} onAddToCart={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /view details/i })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Sizzling Brownie$/ })).toBeNull();
  expect(screen.getByText('Sizzling Brownie')).toBeTruthy();
});
