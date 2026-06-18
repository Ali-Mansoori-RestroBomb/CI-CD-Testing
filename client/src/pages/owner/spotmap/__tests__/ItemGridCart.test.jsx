// client/src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { tokenNumber: 7 } })) } }));
import axios from '../../../../api/axiosInstance.js';
import ItemGridCart from '../ItemGridCart.jsx';

const menu = [{ _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee' }];

describe('ItemGridCart', () => {
  it('tap item adds it to the cart (name now appears in grid + cart)', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    expect(screen.getAllByText('Cappuccino')).toHaveLength(1); // grid only
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(screen.getAllByText('Cappuccino')).toHaveLength(2)); // grid + cart line
  });
  it('punch posts the order with tableId and calls onPunched', async () => {
    const onPunched = vi.fn();
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={onPunched} />);
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/manual', expect.objectContaining({ tableId: 't1', items: expect.any(Array) })));
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });
});
