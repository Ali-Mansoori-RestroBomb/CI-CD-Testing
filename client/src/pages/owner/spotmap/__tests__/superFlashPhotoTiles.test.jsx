import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SuperFlashHome from '../SuperFlashHome.jsx';

const menu = [
  { _id: 'm1', name: 'Mango Malai Bingsu', price: 130, category: 'Bingsu', isVeg: true, isAvailable: true, imageUrl: 'https://cdn.example/mango.jpg' },
  { _id: 'm2', name: 'Taro Boba', price: 170, category: 'Bobas', isVeg: true, isAvailable: true },
];

const props = (flags = {}, settings = {}) => ({
  restaurantId: 'r1',
  restaurant: { _id: 'r1', settings, flags },
  menu,
  categoryColors: {},
  cart: [],
  onCartChange: vi.fn(),
});

const card = (name) => screen.getByRole('button', { name: new RegExp(name) });

describe('Super Flash — photo tiles (flags.flashTilesPunchAck)', () => {
  it('lays items out as Flash POS photo tiles: photo on top, name and price under it', () => {
    render(<SuperFlashHome {...props({ flashTilesPunchAck: true })} />);
    const tile = card('Mango Malai Bingsu');
    expect(tile).toHaveAttribute('data-layout', 'tile');
    const media = tile.querySelector('[data-testid="menu-tile-media"]');
    expect(media).not.toBeNull();
    expect(media.style.backgroundImage).toContain('mango.jpg');
    // Photo comes before the name in the tile, i.e. it sits on top.
    expect(media.compareDocumentPosition(screen.getByText('Mango Malai Bingsu')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the photo even when the old "show images" setting is off — tiles ARE the photo view', () => {
    render(<SuperFlashHome {...props({ flashTilesPunchAck: true }, { fastPos: { showImages: false } })} />);
    expect(card('Mango Malai Bingsu').querySelector('[data-testid="menu-tile-media"]')).not.toBeNull();
  });

  it('gives an item without a photo a coloured tile with its first letter', () => {
    render(<SuperFlashHome {...props({ flashTilesPunchAck: true })} />);
    const media = card('Taro Boba').querySelector('[data-testid="menu-tile-media"]');
    expect(media).toHaveTextContent('T');
  });

  it('still adds to the cart on a tap', () => {
    const p = props({ flashTilesPunchAck: true });
    render(<SuperFlashHome {...p} />);
    fireEvent.click(card('Taro Boba'));
    expect(p.onCartChange).toHaveBeenCalledWith([expect.objectContaining({ menuItemId: 'm2', quantity: 1 })]);
  });

  it('keeps today\'s rows at a store without the switch', () => {
    render(<SuperFlashHome {...props({})} />);
    expect(card('Mango Malai Bingsu')).not.toHaveAttribute('data-layout', 'tile');
  });
});
