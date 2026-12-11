// #311: staff rejected a PWA order from the approval bar, and the diner's screen
// went from "Order submitted" to a green "Order confirmed!" with a step tracker,
// an ETA and "Notify me when ready". The confirmed header showed for every status
// except pending_approval, so a rejection was rendered as a confirmation.
import { render, screen, act, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../api.js', () => ({
  submitReview: vi.fn(() => Promise.resolve({})),
  submitComplaint: vi.fn(() => Promise.resolve({})),
  uploadPhoto: vi.fn(() => Promise.resolve({})),
}));
import OrderConfirmation from '../OrderConfirmation.jsx';

const order = {
  _id: 'O1',
  orderNumber: 'ORD-8714',
  status: 'pending_approval',
  estimatedTime: 10,
  items: [{ name: 'Earl Grey', quantity: 1, price: 126 }],
};

function renderWith(orderResult, orderStatus, props = {}) {
  const r = render(
    <OrderConfirmation
      orderResult={orderResult}
      orderStatus={orderStatus}
      restaurantId="R1"
      restaurantName="Sip & Kush"
      setReviewSubmitted={vi.fn()}
      setComplaintView={vi.fn()}
      setComplaintSubmitted={vi.fn()}
      onOrderAgain={vi.fn()}
      onViewBill={vi.fn()}
      onAskPush={vi.fn()}
      quickAddItems={[{ _id: 'M2', name: 'Pancakes', price: 220 }]}
      onQuickAdd={vi.fn()}
      {...props}
    />,
  );
  // The confirmed check animates in after 500 ms.
  act(() => { vi.advanceTimersByTime(600); });
  return r;
}

describe('OrderConfirmation — declined order (#311)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not call a rejected order confirmed', () => {
    renderWith({ ...order, captainNote: 'Earl Grey is finished' }, 'rejected');
    expect(screen.queryByText(/order confirmed/i)).toBeNull();
    expect(screen.getByText(/order declined/i)).toBeInTheDocument();
    expect(screen.getByText('Earl Grey is finished')).toBeInTheDocument();
  });

  it('drops the tracker, ETA, push prompt and "while you wait" upsell', () => {
    renderWith(order, 'rejected');
    expect(screen.queryByText(/ready in/i)).toBeNull();
    expect(screen.queryByText(/notify me when ready/i)).toBeNull();
    expect(screen.queryByText(/while you wait/i)).toBeNull();
    expect(screen.queryByText('Preparing')).toBeNull();
  });

  it('offers to order again', () => {
    const onOrderAgain = vi.fn();
    renderWith(order, 'rejected', { onOrderAgain });
    fireEvent.click(screen.getByRole('button', { name: /order again/i }));
    expect(onOrderAgain).toHaveBeenCalled();
  });

  it('still confirms an approved order', () => {
    renderWith({ ...order, status: 'received' }, 'received');
    expect(screen.getByText(/order confirmed/i)).toBeInTheDocument();
    expect(screen.queryByText(/order declined/i)).toBeNull();
  });
});
