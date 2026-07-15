// Per-store setting: settings.fastPos.showOffersOnSettle hides the OFFERS +
// promo-code block on the settle sheet (some counters don't want cashiers
// picking offers at settle time). Default = shown.

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({
  QRCodeSVG: (props) => <svg data-testid="upi-qr" {...props} />,
}));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(), patch: vi.fn() },
}));

const restaurantRef = { current: null };
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => restaurantRef.current,
}));

import SettleSheet from '../SettleSheet.jsx';

const offers = [{
  _id: 'of1', label: '15% off', type: 'percentage', value: 15, isActive: true,
  startAt: new Date(Date.now() - 86400000).toISOString(),
  endAt: new Date(Date.now() + 86400000).toISOString(),
}];

const cartProps = {
  restaurantId: 'r1',
  table: { tableId: 'tbl1', tableNumber: 3 },
  mode: 'cart',
  lineItems: [{ name: 'Espresso', quantity: 4, price: 100 }],
  total: 400,
  discounts: [],
  upiId: null,
  primaryLabel: 'Pay & punch',
  onConfirm: vi.fn(),
  onClose: vi.fn(),
  offers,
};

beforeEach(() => { restaurantRef.current = null; });

describe('SettleSheet — showOffersOnSettle setting', () => {
  it('shows the block by default (no setting stored)', () => {
    restaurantRef.current = { settings: { fastPos: {} } };
    render(<SettleSheet {...cartProps} />);
    expect(screen.getByText('Offers')).toBeInTheDocument();
    expect(screen.getByLabelText(/15% off offer/i)).toBeInTheDocument();
  });

  it('hides the whole block (offers + promo code) when the setting is off', () => {
    restaurantRef.current = { settings: { fastPos: { showOffersOnSettle: false } } };
    render(<SettleSheet {...cartProps} />);
    expect(screen.queryByText('Offers')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/promo code/i)).not.toBeInTheDocument();
  });

  it('shows the block when the setting is explicitly on', () => {
    restaurantRef.current = { settings: { fastPos: { showOffersOnSettle: true } } };
    render(<SettleSheet {...cartProps} />);
    expect(screen.getByText('Offers')).toBeInTheDocument();
  });
});
