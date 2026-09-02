/**
 * A guest who joined the waitlist already handed over their name/phone to get
 * seated. This closes the gap where the captain punching their first order had
 * to ask for it all over again — OrderScreen looks up the most recent seating
 * for this table and offers it as a pre-fill, never overwriting anything the
 * captain already typed.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1' } })) },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));

const getPendingWaitlistGuest = vi.fn();
vi.mock('../../../../api/spotmap.js', () => ({ getPendingWaitlistGuest: (...a) => getPendingWaitlistGuest(...a) }));

import OrderScreen from '../OrderScreen.jsx';

const menu = [{ _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true }];

function renderOS({ target = { tableId: 't1', label: 'Spot 3' }, ...overrides } = {}) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={menu}
      favorites={menu}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      restaurant={{ flags: {}, settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [] }, paymentConfig: { upiId: null } }}
      target={target}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />,
  );
}

describe('waitlist guest pre-fill', () => {
  beforeEach(() => getPendingWaitlistGuest.mockReset());

  it('pre-fills name and phone from the most recently seated waitlist guest', async () => {
    getPendingWaitlistGuest.mockResolvedValue({ name: 'Priya', phone: '9876543210' });
    renderOS();
    expect(getPendingWaitlistGuest).toHaveBeenCalledWith('r1', 't1');
    await waitFor(() => expect(screen.getByDisplayValue('Priya')).toBeInTheDocument());
    expect(screen.getByDisplayValue('9876543210')).toBeInTheDocument();
  });

  it('does not touch the fields when nobody was recently seated here', async () => {
    getPendingWaitlistGuest.mockResolvedValue(null);
    renderOS();
    await waitFor(() => expect(getPendingWaitlistGuest).toHaveBeenCalled());
    expect(screen.getByPlaceholderText(/name/i).value).toBe('');
  });

  it('never overwrites a name the captain already typed before the lookup resolves', async () => {
    let resolveGuest;
    getPendingWaitlistGuest.mockReturnValue(new Promise((r) => { resolveGuest = r; }));
    renderOS();

    const nameInput = screen.getByPlaceholderText(/name/i);
    fireEvent.change(nameInput, { target: { value: 'Walk-in Ravi' } });

    resolveGuest({ name: 'Priya', phone: '9876543210' });
    await waitFor(() => expect(screen.queryByDisplayValue('9876543210')).toBeInTheDocument());
    // Name stays what the captain typed; only the still-empty phone field takes the suggestion.
    expect(screen.getByDisplayValue('Walk-in Ravi')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Priya')).toBeNull();
  });

  it('does not look anything up for a counter/no-table target', () => {
    renderOS({ target: { label: 'Counter' } });
    expect(getPendingWaitlistGuest).not.toHaveBeenCalled();
  });
});
