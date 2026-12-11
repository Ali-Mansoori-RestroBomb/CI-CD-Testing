import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'o1' } } })),
    get: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
];

const props = (flag, over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  restaurant: {
    _id: 'r1',
    settings: { fastPos: { captureCustomer: false } },
    flags: { fastPayChips: flag },
  },
  fastKeys: {},
  initialCart: [],
  onPunched: vi.fn(),
  onBack: vi.fn(),
  onHold: vi.fn(),
  ...over,
});

/** SuperFlashScreen renders the desktop sidebar AND the mobile bar at once —
 *  jsdom does not evaluate the Tailwind media queries — so every footer control
 *  exists twice. Act on the first and assert on the POST, which happens once. */
const addAnItem = () => fireEvent.click(screen.getAllByRole('button', { name: /Cold Coffee/ })[0]);
const chip = (name) => screen.getAllByRole('button', { name })[0];
const payButton = () => screen.getAllByRole('button', { name: /^pay/i })[0];

describe('Super Flash — Cash / UPI chips', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows no chips at a store without the flag', () => {
    render(<SuperFlashScreen {...props(false)} />);
    addAnItem();
    expect(screen.queryAllByRole('button', { name: 'Cash' })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: 'UPI' })).toHaveLength(0);
  });

  it('shows Cash and UPI with the flag on', () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    expect(screen.getAllByRole('button', { name: 'Cash' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'UPI' }).length).toBeGreaterThan(0);
  });

  it('tapping a chip only arms it — nothing is punched', () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('Cash'));
    expect(chip('Cash')).toHaveAttribute('aria-pressed', 'true');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('tapping the armed chip again disarms it, so a wrong pick costs one tap', () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('Cash'));
    fireEvent.click(chip('Cash'));
    expect(chip('Cash')).toHaveAttribute('aria-pressed', 'false');
  });

  it('Pay with a chip armed punches with that payment method and no settle sheet', async () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('Cash'));
    fireEvent.click(payButton());
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    const [url, body] = axios.post.mock.calls[0];
    expect(url).toBe('/restaurants/r1/orders/manual');
    expect(body.paymentMethod).toBe('cash');
    expect(screen.queryByText(/settle/i)).not.toBeInTheDocument();
  });

  it('carries the armed method through to the punch for UPI too', async () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('UPI'));
    fireEvent.click(payButton());
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    expect(axios.post.mock.calls[0][1].paymentMethod).toBe('upi');
  });

  it('Pay with nothing armed still opens the settle sheet and punches nothing yet', () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(payButton());
    expect(axios.post).not.toHaveBeenCalled();
    expect(screen.getAllByText(/settle|pay & punch/i).length).toBeGreaterThan(0);
  });

  it('names the armed method on the Pay button so the cashier sees what will happen', () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('UPI'));
    expect(screen.getAllByRole('button', { name: /Pay · UPI/ }).length).toBeGreaterThan(0);
  });

  it('punches the same cart the settle sheet would — items, totals and takeaway flag intact', async () => {
    render(<SuperFlashScreen {...props(true)} />);
    addAnItem();
    fireEvent.click(chip('Cash'));
    fireEvent.click(payButton());
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    const body = axios.post.mock.calls[0][1];
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    expect(body.isTakeaway).toBe(true);
  });
});
