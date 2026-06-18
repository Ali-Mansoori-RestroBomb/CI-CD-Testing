import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../api/orders.js', () => ({ markItemsServed: vi.fn(() => Promise.resolve({ servedOrderIds: ['o1'] })) }));
import { markItemsServed } from '../../../api/orders.js';
import { ServeItemButton } from '../CafeView.jsx';

describe('ServeItemButton', () => {
  it('calls markItemsServed with the order + item index', async () => {
    const onServed = vi.fn();
    render(<ServeItemButton restaurantId="r1" orderId="o1" itemIndex={2} served={false} onServed={onServed} />);
    fireEvent.click(screen.getByRole('button', { name: /serve/i }));
    await waitFor(() => expect(markItemsServed).toHaveBeenCalledWith('r1', [{ orderId: 'o1', itemIndex: 2 }]));
    await waitFor(() => expect(onServed).toHaveBeenCalled());
  });
  it('shows Served (struck) and no button once served', () => {
    render(<ServeItemButton restaurantId="r1" orderId="o1" itemIndex={2} served={true} onServed={() => {}} />);
    expect(screen.queryByRole('button', { name: /serve/i })).toBeNull();
    expect(screen.getByText(/served/i)).toBeInTheDocument();
  });
});
