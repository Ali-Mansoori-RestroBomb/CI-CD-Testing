import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockPreview = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({ previewDeduction: (...a) => mockPreview(...a) }));

import DeductionPreview from '../DeductionPreview.jsx';

const SIZES = [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }];

beforeEach(() => {
  vi.clearAllMocks();
  mockPreview.mockResolvedValue({ data: { lines: [
    { ingredientId: 'a', name: 'Large cup', unit: 'piece', qty: 1 },
    { ingredientId: 'b', name: 'Milk', unit: 'litre', qty: 0.3 },
  ], unresolved: [] } });
});

describe('DeductionPreview', () => {
  it('sends the chosen size and order type, and lists what comes out', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Large' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delivery' }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(mockPreview).toHaveBeenCalledWith('r1', { menuItemId: 'd1', variantKey: 'large', orderType: 'delivery', quantity: 1 });
    expect(await screen.findByText(/1 piece Large cup/i)).toBeInTheDocument();
    expect(screen.getByText(/0.3 litre Milk/i)).toBeInTheDocument();
  });

  it('says so when the order takes nothing', async () => {
    mockPreview.mockResolvedValue({ data: { lines: [], unresolved: [] } });
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={[]} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(await screen.findByText(/takes nothing from stock/i)).toBeInTheDocument();
  });

  it('warns that unsaved edits are not in the preview', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    expect(screen.getByText(/save first/i)).toBeInTheDocument();
  });

  it('resets the picked size when sizes arrive after mount, not the stale one', async () => {
    const { rerender } = render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={[]} dirty={false} />);
    rerender(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(mockPreview).toHaveBeenCalledWith('r1', { menuItemId: 'd1', variantKey: 'small', orderType: 'dine_in', quantity: 1 });
  });

  it('clears the old result when a different size is picked', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Large' }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(await screen.findByText(/1 piece Large cup/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Small' }));
    expect(screen.queryByText(/1 piece Large cup/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0.3 litre Milk/i)).not.toBeInTheDocument();
  });

  it('clears the old result when a failing Show follows a successful one', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(await screen.findByText(/1 piece Large cup/i)).toBeInTheDocument();

    mockPreview.mockRejectedValueOnce({ response: { data: { error: 'Dish not found' } } });
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(await screen.findByText(/dish not found/i)).toBeInTheDocument();
    expect(screen.queryByText(/1 piece Large cup/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0.3 litre Milk/i)).not.toBeInTheDocument();
  });
});
