// Draggable category order in the POS rail (#12, Luscious).
//
// Default is alphabetical; an owner can arrange the rail by dragging and the
// order persists to settings.categoryOrder.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';
import CategoryArranger from '../CategoryArranger.jsx';

const menu = [
  { _id: 'm1', name: 'Pizza Marg', price: 200, category: 'Pizza' },
  { _id: 'm2', name: 'Idli', price: 80, category: 'Breakfast' },
  { _id: 'm3', name: 'Latte', price: 150, category: 'Cold Coffee' },
];

function renderOS(categoryOrder) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={menu}
      favorites={[]}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={{ tableId: 't1', label: 'Spot 3' }}
      restaurant={{ settings: categoryOrder ? { categoryOrder } : {} }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
    />
  );
}

/** Category rail rows, in DOM order. */
const railOrder = (container) =>
  [...container.querySelectorAll('button[aria-pressed]')]
    .map((b) => b.getAttribute('aria-label'))
    .filter((l) => ['Pizza', 'Breakfast', 'Cold Coffee'].includes(l));

beforeEach(() => { axios.patch.mockClear(); });

describe('category rail ordering', () => {
  it('is alphabetical by default', () => {
    const { container } = renderOS(undefined);
    expect(railOrder(container)).toEqual(['Breakfast', 'Cold Coffee', 'Pizza']);
  });

  it('follows a saved arrangement', () => {
    const { container } = renderOS(['Pizza', 'Cold Coffee', 'Breakfast']);
    expect(railOrder(container)).toEqual(['Pizza', 'Cold Coffee', 'Breakfast']);
  });

  it('puts a category the owner never arranged at the end, alphabetically', () => {
    const { container } = renderOS(['Pizza']);
    expect(railOrder(container)).toEqual(['Pizza', 'Breakfast', 'Cold Coffee']);
  });
});

describe('arrange mode', () => {
  it('is behind an explicit toggle, not always draggable', () => {
    // The rail scrolls vertically and a drag is vertical too — always-on dragging
    // would reorder the menu whenever a cashier scrolled it during service.
    const { container } = renderOS(undefined);
    expect(container.querySelector('[data-testid="category-arranger"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /arrange/i }));
    expect(container.querySelector('[data-testid="category-arranger"]')).toBeTruthy();
  });

  it('saves the arrangement to settings.categoryOrder', async () => {
    render(
      <CategoryArranger
        categories={['Breakfast', 'Cold Coffee', 'Pizza']}
        colourFor={() => '#000'}
        onCancel={vi.fn()}
        onSave={async (list) => { await axios.patch('/restaurants/me', { settings: { categoryOrder: list } }); }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /done/i }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    expect(axios.patch.mock.calls[0][1]).toEqual({
      settings: { categoryOrder: ['Breakfast', 'Cold Coffee', 'Pizza'] },
    });
  });

  it('cancelling discards without saving', () => {
    const onCancel = vi.fn();
    render(
      <CategoryArranger categories={['A', 'B']} colourFor={() => '#000'} onCancel={onCancel} onSave={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalled();
    expect(axios.patch).not.toHaveBeenCalled();
  });

  it('renders one draggable row per category', () => {
    const { container } = render(
      <CategoryArranger categories={['A', 'B', 'C']} colourFor={() => '#000'} onCancel={vi.fn()} onSave={vi.fn()} />
    );
    expect(container.querySelectorAll('[data-testid="arrange-row"]').length).toBe(3);
  });

  it('rows opt out of browser touch scrolling so a drag is not stolen by the scroller', () => {
    const { container } = render(
      <CategoryArranger categories={['A', 'B']} colourFor={() => '#000'} onCancel={vi.fn()} onSave={vi.fn()} />
    );
    expect(container.querySelector('[data-testid="arrange-row"]').className).toMatch(/touch-none/);
  });

  it('reorders on drag and saves the NEW order, not the original', async () => {
    // jsdom gives every element a zero rect, so stub the row bounds the drag
    // maths reads. Without this the test would pass on a no-op drag.
    const onSave = vi.fn();
    const { container } = render(
      <CategoryArranger
        categories={['Breakfast', 'Cold Coffee', 'Pizza']}
        colourFor={() => '#000'}
        onCancel={vi.fn()}
        onSave={onSave}
      />
    );
    const rows = [...container.querySelectorAll('[data-testid="arrange-row"]')];
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => ({ top: i * 44, bottom: (i + 1) * 44, height: 44 });
      row.setPointerCapture = () => {};
      row.releasePointerCapture = () => {};
    });

    // Drag the first row (Breakfast) down past the third row.
    fireEvent.pointerDown(rows[0], { button: 0, pointerId: 1 });
    fireEvent.pointerMove(rows[0], { pointerId: 1, clientY: 44 * 2 + 10 });
    fireEvent.pointerUp(rows[0], { pointerId: 1 });

    fireEvent.click(screen.getByRole('button', { name: /done/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toEqual(['Cold Coffee', 'Pizza', 'Breakfast']);
  });
});
