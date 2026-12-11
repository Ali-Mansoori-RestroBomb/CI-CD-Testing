// 9 Teas #15: an order placed without sharing the phone's location goes through,
// flagged for staff — and the customer is told why it may take a moment.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api.js', () => ({
  submitReview: vi.fn(() => Promise.resolve({})),
  submitComplaint: vi.fn(() => Promise.resolve({})),
  uploadPhoto: vi.fn(() => Promise.resolve({})),
}));
import OrderConfirmation from '../OrderConfirmation.jsx';

const base = { _id: 'O1', orderNumber: 'ORD-1', status: 'pending_approval', items: [{ name: 'Chai', quantity: 1, price: 20 }] };
const renderWith = (orderResult) => render(
  <OrderConfirmation orderResult={orderResult} orderStatus="pending_approval" restaurantId="R1" restaurantName="9 Teas"
    setReviewSubmitted={vi.fn()} setComplaintView={vi.fn()} setComplaintSubmitted={vi.fn()} onOrderAgain={vi.fn()} onViewBill={vi.fn()} />
);

describe('OrderConfirmation — location warning', () => {
  it('warns the customer when the order was placed without a location', () => {
    renderWith({ ...base, locationCheck: { verdict: 'no_location' } });
    expect(screen.getByText(/location not shared/i)).toBeInTheDocument();
    expect(screen.getByText(/staff will confirm your order before it.s prepared/i)).toBeInTheDocument();
  });

  it('says nothing when the location was checked and fine', () => {
    renderWith({ ...base, locationCheck: { verdict: 'ok', distanceMeters: 12 } });
    expect(screen.queryByText(/location not shared/i)).toBeNull();
  });

  it('says nothing at a store that does not run the check', () => {
    renderWith(base);
    expect(screen.queryByText(/location not shared/i)).toBeNull();
  });
});
