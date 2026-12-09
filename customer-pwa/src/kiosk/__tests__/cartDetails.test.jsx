/**
 * Vitest: CartScreen + DetailsScreen.
 * - CartScreen: qty +/- calls onQty(lineId, delta); remove calls onRemove(lineId);
 *   "Add more" calls onAddMore; running total reflects cart.total; Checkout calls onCheckout.
 * - DetailsScreen: on-screen numeric keypad drives the phone field. When askPhone is
 *   true, submit is disabled until 10 digits are entered via the keypad, then enabled
 *   and calls onSubmit({ name, phone }). When askPhone is false, submit is allowed
 *   immediately (name-only or empty).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CartScreen from '../screens/CartScreen.jsx';
import DetailsScreen from '../screens/DetailsScreen.jsx';

function makeCart(items) {
  const total = items.reduce((sum, line) => sum + line.price * line.qty, 0);
  const count = items.reduce((sum, line) => sum + line.qty, 0);
  return { items, count, total };
}

describe('CartScreen', () => {
  const line1 = {
    lineId: 'item-1|big|cheese',
    itemId: 'item-1',
    name: 'Big Crunch',
    variantLabel: 'Big',
    addOns: [{ label: 'Extra Cheese' }, { label: 'Extra Paneer' }],
    price: 199,
    qty: 1,
  };
  const line2 = {
    lineId: 'item-2||',
    itemId: 'item-2',
    name: 'Medium Crunch',
    variantLabel: 'Medium',
    addOns: [],
    price: 119,
    qty: 2,
  };

  it('renders lines with variant + add-ons and the running total', () => {
    const cart = makeCart([line1, line2]);
    render(
      <CartScreen cart={cart} onQty={vi.fn()} onRemove={vi.fn()} onAddMore={vi.fn()} onCheckout={vi.fn()} />
    );
    expect(screen.getByText('Big Crunch')).toBeInTheDocument();
    expect(screen.getByText('Big · +Extra Cheese · +Extra Paneer')).toBeInTheDocument();
    expect(screen.getByTestId('kiosk-cart-total')).toHaveTextContent('437');
  });

  it('tapping + / - calls onQty with the line id and delta', () => {
    const cart = makeCart([line1, line2]);
    const onQty = vi.fn();
    render(
      <CartScreen cart={cart} onQty={onQty} onRemove={vi.fn()} onAddMore={vi.fn()} onCheckout={vi.fn()} />
    );

    fireEvent.click(screen.getByTestId(`kiosk-cart-qty-inc-${line1.lineId}`));
    expect(onQty).toHaveBeenCalledWith(line1.lineId, 1);

    fireEvent.click(screen.getByTestId(`kiosk-cart-qty-dec-${line2.lineId}`));
    expect(onQty).toHaveBeenCalledWith(line2.lineId, -1);
  });

  it('calls onRemove, onAddMore, and onCheckout', () => {
    const cart = makeCart([line1]);
    const onRemove = vi.fn();
    const onAddMore = vi.fn();
    const onCheckout = vi.fn();
    render(
      <CartScreen cart={cart} onQty={vi.fn()} onRemove={onRemove} onAddMore={onAddMore} onCheckout={onCheckout} />
    );

    fireEvent.click(screen.getByTestId(`kiosk-cart-remove-${line1.lineId}`));
    expect(onRemove).toHaveBeenCalledWith(line1.lineId);

    fireEvent.click(screen.getByTestId('kiosk-cart-add-more'));
    expect(onAddMore).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('kiosk-cart-checkout'));
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });
});

describe('DetailsScreen', () => {
  function tapDigits(digits) {
    for (const d of digits) {
      fireEvent.click(screen.getByTestId(`kiosk-keypad-${d}`));
    }
  }

  it('blocks submit until 10 phone digits are entered via the keypad, then submits', () => {
    const onSubmit = vi.fn();
    render(<DetailsScreen askName askPhone onSubmit={onSubmit} />);

    fireEvent.change(screen.getByTestId('kiosk-details-name-input'), {
      target: { value: 'Sahil' },
    });

    tapDigits('98765432');
    expect(screen.getByTestId('kiosk-details-submit')).toBeDisabled();

    tapDigits('10');
    expect(screen.getByTestId('kiosk-details-submit')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('kiosk-details-submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Sahil', phone: '9876543210' });
  });

  it('backspace removes the last digit and re-disables submit', () => {
    const onSubmit = vi.fn();
    render(<DetailsScreen askName={false} askPhone onSubmit={onSubmit} />);

    tapDigits('9876543210');
    expect(screen.getByTestId('kiosk-details-submit')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('kiosk-keypad-backspace'));
    expect(screen.getByTestId('kiosk-details-submit')).toBeDisabled();
  });

  it('allows submit immediately when askPhone is false (name-only)', () => {
    const onSubmit = vi.fn();
    render(<DetailsScreen askName askPhone={false} onSubmit={onSubmit} />);

    expect(screen.getByTestId('kiosk-details-submit')).not.toBeDisabled();
    expect(screen.queryByTestId('kiosk-keypad-1')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('kiosk-details-name-input'), {
      target: { value: 'Priya' },
    });
    fireEvent.click(screen.getByTestId('kiosk-details-submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Priya', phone: '' });
  });
});
