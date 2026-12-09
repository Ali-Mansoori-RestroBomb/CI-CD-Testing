import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CartScreen from '../screens/CartScreen.jsx';

const base = {
  restaurant: { name: 'Cafe' },
  cart: { items: [], count: 0, total: 0 },
  onQty: () => {}, onRemove: () => {}, onAddMore: () => {}, onCheckout: () => {}, onBack: () => {},
  onLineNote: () => {}, onOrderNote: () => {}, tip: 0, onTip: () => {},
};

describe('CartScreen upsell', () => {
  it('renders the upsell strip and fires onAddUpsell', () => {
    const onAddUpsell = vi.fn();
    render(<CartScreen {...base} upsellSuggestions={[{ menuItemId: 'm1', name: 'Fries', price: 60 }]} onAddUpsell={onAddUpsell} />);
    expect(screen.getByText('Fries')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Fries'));
    expect(onAddUpsell).toHaveBeenCalledWith('m1');
  });
  it('no strip when suggestions empty', () => {
    render(<CartScreen {...base} upsellSuggestions={[]} onAddUpsell={() => {}} />);
    expect(screen.queryByText(/You might also like/i)).toBeNull();
  });
});
