// client/src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { tokenNumber: 1 } })) } }));
import axios from '../../../../api/axiosInstance.js';
import ItemGridCart from '../ItemGridCart.jsx';

const menu = [{ _id: 'm1', name: 'Tea', price: 100, category: 'Drinks' }];
const presets = [{ name: 'Container', type: 'flat', value: 10, enabled: true }];

describe('ItemGridCart charges', () => {
  it('adds a preset charge into the punch payload', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} presetCharges={presets} target={{ tableId: 't1' }} onPunched={() => {}} />);
    fireEvent.click(screen.getByText('Tea'));
    fireEvent.click(screen.getByRole('button', { name: /add charge/i }));
    fireEvent.click(screen.getByRole('button', { name: /Container/ }));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/manual', expect.objectContaining({ charges: [{ name: 'Container', amount: 10 }] })));
  });
});
