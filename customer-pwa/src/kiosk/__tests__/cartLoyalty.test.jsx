import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CartScreen from '../screens/CartScreen.jsx';

const base = {
  restaurant: { name: 'Cafe' },
  cart: { items: [{ lineId: 'l1', itemId: 'm1', name: 'Plate', price: 360, qty: 1 }], count: 1, total: 360 },
  onQty: () => {}, onRemove: () => {}, onAddMore: () => {}, onCheckout: () => {}, onBack: () => {},
  onLineNote: () => {}, onOrderNote: () => {}, tip: 0, onTip: () => {},
};

describe('CartScreen loyalty', () => {
  it('shows balance + redeem toggle; clicking calls onToggleRedeem(true)', () => {
    const onToggleRedeem = vi.fn();
    render(<CartScreen {...base} loyalty={{ points: 146, perPoint: 0.5, min: 50 }} redeemOn={false} onToggleRedeem={onToggleRedeem} />);
    expect(screen.getByText(/146 pts/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('kiosk-cart-redeem'));
    expect(onToggleRedeem).toHaveBeenCalledWith(true);
  });

  it('with redeemOn: shows a loyalty discount line and total nets the redeem', () => {
    render(<CartScreen {...base} loyalty={{ points: 146, perPoint: 0.5, min: 50 }} redeemOn onToggleRedeem={() => {}} />);
    expect(screen.getByTestId('kiosk-cart-redeem-line')).toHaveTextContent('73');
    // 360 − 73 (+ tip 0) = 287
    expect(screen.getByTestId('kiosk-cart-total')).toHaveTextContent('287');
  });

  it('no loyalty → shows "Add your number" which calls onIdentify', () => {
    const onIdentify = vi.fn();
    render(<CartScreen {...base} loyalty={null} onIdentify={onIdentify} />);
    expect(screen.queryByTestId('kiosk-cart-redeem')).toBeNull();
    fireEvent.click(screen.getByTestId('kiosk-cart-identify'));
    expect(onIdentify).toHaveBeenCalled();
  });

  it('redeem toggle hidden when the preview yields nothing (below min)', () => {
    render(<CartScreen {...base} loyalty={{ points: 40, perPoint: 0.5, min: 50 }} redeemOn={false} onToggleRedeem={() => {}} />);
    expect(screen.queryByTestId('kiosk-cart-redeem')).toBeNull();
  });
});
