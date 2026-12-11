import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TokenTabSheet from '../TokenTabSheet.jsx';
import { useAuthStore } from '../../../../store/authStore.js';

const post = vi.fn(() => Promise.resolve({ data: {} }));
const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: (...a) => post(...a),
    patch: (...a) => patch(...a),
  },
}));

const order = {
  _id: 'o1',
  tokenNumber: 7,
  total: 240,
  roundSeq: 2,
  status: 'preparing',
  customerName: 'Blue shirt',
  items: [
    { _id: 'i1', name: 'Veg Roll', quantity: 1, price: 90, roundSeq: 1 },
    { _id: 'i2', name: 'Samosa', quantity: 2, price: 75, roundSeq: 2 },
  ],
};

const props = (over = {}) => ({
  restaurantId: 'r1',
  order,
  onAddItems: vi.fn(),
  onSettle: vi.fn(),
  onClose: vi.fn(),
  onRefresh: vi.fn(),
  ...over,
});

beforeEach(() => { post.mockClear(); patch.mockClear(); });

describe('TokenTabSheet', () => {
  it('shows the token, the label and the running total', () => {
    render(<TokenTabSheet {...props()} />);
    expect(screen.getByText('#7')).toBeTruthy();
    expect(screen.getByDisplayValue('Blue shirt')).toBeTruthy();
    expect(screen.getByText(/240/)).toBeTruthy();
  });

  it('groups items by round', () => {
    render(<TokenTabSheet {...props()} />);
    expect(screen.getByText(/Round 1/i)).toBeTruthy();
    expect(screen.getByText(/Round 2/i)).toBeTruthy();
    expect(screen.getByText('Veg Roll')).toBeTruthy();
    expect(screen.getByText('Samosa')).toBeTruthy();
  });

  it('treats an unstamped item as round 1', () => {
    const legacy = { ...order, items: [{ _id: 'i1', name: 'Chai', quantity: 1, price: 20 }] };
    render(<TokenTabSheet {...props({ order: legacy })} />);
    expect(screen.getByText(/Round 1/i)).toBeTruthy();
  });

  it('hands off to add-items', () => {
    const p = props();
    render(<TokenTabSheet {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /add items/i }));
    expect(p.onAddItems).toHaveBeenCalledWith(order);
  });

  it('hands off to settle', () => {
    const p = props();
    render(<TokenTabSheet {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /bill & pay/i }));
    expect(p.onSettle).toHaveBeenCalledWith(order);
  });

  it('saves the label on blur and refreshes', async () => {
    const p = props();
    render(<TokenTabSheet {...p} />);
    const input = screen.getByLabelText(/label this token/i);
    fireEvent.change(input, { target: { value: 'Corner table' } });
    fireEvent.blur(input);
    await waitFor(() => expect(patch).toHaveBeenCalledWith(
      '/restaurants/r1/orders/o1/customer',
      { customerName: 'Corner table' },
    ));
    await waitFor(() => expect(p.onRefresh).toHaveBeenCalled());
  });

  it('does not patch when the label is unchanged', () => {
    render(<TokenTabSheet {...props()} />);
    fireEvent.blur(screen.getByLabelText(/label this token/i));
    expect(patch).not.toHaveBeenCalled();
  });

  it('voids a line through the existing endpoint', async () => {
    const p = props();
    render(<TokenTabSheet {...p} />);
    fireEvent.click(screen.getByLabelText(/remove Veg Roll/i));
    await waitFor(() => expect(post).toHaveBeenCalledWith(
      '/restaurants/r1/orders/o1/items/i1/cancel',
      { reason: 'other', reasonNote: 'flash_pos_void' },
    ));
    await waitFor(() => expect(p.onRefresh).toHaveBeenCalled());
  });

  it('offers no remove control for a captain', () => {
    useAuthStore.setState({ user: { role: 'captain' } });
    render(<TokenTabSheet {...props()} />);
    expect(screen.queryByLabelText(/remove Veg Roll/i)).toBeNull();
    useAuthStore.setState({ user: null });
  });

  it('shows a voided line struck through and offers no remove for it', () => {
    const withVoid = {
      ...order,
      items: [{ _id: 'i1', name: 'Veg Roll', quantity: 1, price: 90, roundSeq: 1, billAdjustment: { voided: true } }],
    };
    render(<TokenTabSheet {...props({ order: withVoid })} />);
    expect(screen.getByText('Veg Roll').className).toMatch(/line-through/);
    expect(screen.queryByLabelText(/remove Veg Roll/i)).toBeNull();
  });

  it('closes on the close button', () => {
    const p = props();
    render(<TokenTabSheet {...p} />);
    fireEvent.click(screen.getByLabelText(/^close$/i));
    expect(p.onClose).toHaveBeenCalled();
  });
});
