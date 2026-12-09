// settings.fastPos.showImages on the SPOT-MAP POS (#6, Pizza).
//
// The toggle was only ever honoured by QsrPosPage (/qsr-pos). OrderScreen — the
// grid stores actually punch on via SpotMap — always drew a 4:3 photo/colour tile,
// so turning photos off changed nothing on the screen the client was looking at.
//
// The ask was a denser, text-only grid to fit more items per screen, so with the
// setting off the tile must be GONE, not merely image-less: the placeholder block
// occupies the same space as a photo.

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1' } })) },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: ({ value }) => <svg data-value={value} /> }));

import OrderScreen from '../OrderScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true, imageUrl: 'https://cdn/x.jpg' },
  { _id: 'm2', name: 'Burger', price: 250, category: 'Food', isVeg: false },
];

function renderOS(showImages) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={menu}
      favorites={[menu[0]]}
      categoryColors={{ Coffee: '#ef4444', Food: '#3b82f6' }}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={{ tableId: 't1', label: 'Spot 3' }}
      restaurant={{ settings: { fastPos: { showImages } } }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
    />
  );
}

const tiles = (c) => c.querySelectorAll('[data-testid="menu-tile-media"]');

describe('OrderScreen photo toggle', () => {
  it('renders photo tiles when showImages is on', () => {
    const { container } = renderOS(true);
    expect(tiles(container).length).toBeGreaterThan(0);
  });

  it('renders NO photo tile when showImages is off', () => {
    const { container } = renderOS(false);
    expect(tiles(container).length).toBe(0);
  });

  it('still shows the item name and price with photos off', () => {
    // Hiding photos must not hide the thing being punched.
    renderOS(false);
    expect(screen.getAllByText('Cappuccino').length).toBeGreaterThan(0);
  });

  it('defaults to hidden when the setting is absent, matching the schema default', () => {
    const { container } = render(
      <OrderScreen
        restaurantId="r1"
        menu={menu}
        favorites={[menu[0]]}
        categoryColors={{}}
        fastOrderMode="both"
        presetCharges={[]}
        offers={[]}
        target={{ tableId: 't1', label: 'Spot 3' }}
        onPunched={vi.fn()}
        onBack={vi.fn()}
        onHold={vi.fn()}
      />
    );
    expect(tiles(container).length).toBe(0);
  });

  it('keeps the name clear of the fast-key and veg badges when photos are off', () => {
    // The keycap (top-left) and veg dot / qty badge (top-right) are absolutely
    // positioned to sit over the PHOTO. With the photo gone the name becomes the
    // topmost content, and without reserved space the badge sits on top of it —
    // "Americano" rendered as "mericano".
    const { container } = renderOS(false);
    const name = [...container.querySelectorAll('div')].find((d) => d.textContent.trim() === 'Cappuccino');
    expect(name).toBeTruthy();
    expect(name.className).toMatch(/pl-/);  // clears the fast-key keycap
    expect(name.className).toMatch(/pr-/);  // clears the veg dot / qty badge
  });

  it('does not reserve that space when photos are on', () => {
    const { container } = renderOS(true);
    const name = [...container.querySelectorAll('div')].find((d) => d.textContent.trim() === 'Cappuccino');
    expect(name).toBeTruthy();
    expect(name.className).not.toMatch(/pl-/);
  });

  it('gives text-only tiles a floor height so they are not cramped tap targets', () => {
    const { container } = renderOS(false);
    const tile = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Cappuccino'));
    expect(tile).toBeTruthy();
    expect(tile.className).toMatch(/min-h-/);
  });

  it('does not force a floor height when photos are on', () => {
    // With a 4:3 photo the tile already has plenty of height; a min-height here
    // would fight the aspect ratio.
    const { container } = renderOS(true);
    const tile = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Cappuccino'));
    expect(tile).toBeTruthy();
    expect(tile.className).not.toMatch(/min-h-/);
  });
});
