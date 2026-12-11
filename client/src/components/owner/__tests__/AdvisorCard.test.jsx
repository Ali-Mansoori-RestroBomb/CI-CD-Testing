import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AdvisorCard from '../AdvisorCard.jsx';
import { confirmAdvisorAction } from '../../../api/brain.js';

vi.mock('../../../api/brain', () => ({
  fetchAdvisor: vi.fn(),
  confirmAdvisorAction: vi.fn(),
}));

vi.mock('../../../api/inventory', () => ({
  quickPurchaseStock: vi.fn(() => Promise.resolve({ data: {} })),
}));

import { fetchAdvisor } from '../../../api/brain.js';
import { quickPurchaseStock } from '../../../api/inventory.js';

const ITEM = {
  id: 'stock:i1',
  category: 'stock',
  severity: 'high',
  title: '⚠️ Avocado khatam — reorder karo',
  action: { label: 'Add 6 piece Avocado', tool: 'add_stock', params: { ingredientId: 'i1', quantity: 6 } },
};

describe('AdvisorCard', () => {
  beforeEach(() => {
    fetchAdvisor.mockReset();
    confirmAdvisorAction.mockReset();
  });

  it('renders the top advisor items with their action label', async () => {
    fetchAdvisor.mockResolvedValue({ items: [ITEM] });
    render(<AdvisorCard restaurantId="r1" />);
    expect(await screen.findByText(/Avocado khatam/)).toBeInTheDocument();
    expect(await screen.findByText(/Add 6 piece Avocado/)).toBeInTheDocument();
  });

  it('renders nothing when there are no items', async () => {
    fetchAdvisor.mockResolvedValue({ items: [] });
    const { container } = render(<AdvisorCard restaurantId="r1" />);
    await waitFor(() => expect(fetchAdvisor).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders acknowledgments', async () => {
    fetchAdvisor.mockResolvedValue({
      acknowledgments: ['✅ Milk theek ho gaya'],
      items: [ITEM],
    });
    render(<AdvisorCard restaurantId="r1" />);
    expect(await screen.findByText(/Milk theek ho gaya/)).toBeInTheDocument();
  });

  it('renders the card when there are only acknowledgments and no items', async () => {
    fetchAdvisor.mockResolvedValue({
      acknowledgments: ['✅ Milk theek ho gaya'],
      items: [],
    });
    const { container } = render(<AdvisorCard restaurantId="r1" />);
    expect(await screen.findByText(/Milk theek ho gaya/)).toBeInTheDocument();
    expect(container).not.toBeEmptyDOMElement();
  });

  it('renders nothing when the fetch fails', async () => {
    fetchAdvisor.mockRejectedValue(new Error('nope'));
    const { container } = render(<AdvisorCard restaurantId="r1" />);
    await waitFor(() => expect(fetchAdvisor).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('confirms an action and optimistically removes the item', async () => {
    const user = userEvent.setup();
    // Initial load has the item; the post-action refresh recompute no longer does.
    fetchAdvisor.mockResolvedValueOnce({ items: [ITEM] }).mockResolvedValue({ items: [] });
    confirmAdvisorAction.mockResolvedValue({ ok: true });
    render(<AdvisorCard restaurantId="r1" />);

    const button = await screen.findByText(/Add 6 piece Avocado/);
    await user.click(button);

    expect(confirmAdvisorAction).toHaveBeenCalledWith('r1', ITEM.action);
    await waitFor(() => expect(screen.queryByText(/Avocado khatam/)).not.toBeInTheDocument());
  });

  it('caps rendered items at 5', async () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      id: `item-${i}`,
      category: 'stock',
      title: `Item number ${i}`,
    }));
    fetchAdvisor.mockResolvedValue({ items });
    render(<AdvisorCard restaurantId="r1" />);
    await screen.findByText(/Item number 0/);
    expect(screen.queryByText(/Item number 5/)).not.toBeInTheDocument();
  });

  it('renders the awareness line when Sling has learned a profile', async () => {
    fetchAdvisor.mockResolvedValue({
      awareness: { kind: 'slot', confidence: 'high', summary: 'High-volume counter; peak 20:00.', peak: '20:00' },
      items: [ITEM],
      acknowledgments: [],
    });
    render(<AdvisorCard restaurantId="r1" />);
    expect(await screen.findByText(/Sling ne seekha/)).toBeInTheDocument();
    expect(await screen.findByText(/High-volume counter/)).toBeInTheDocument();
  });

  it('a stock reorder opens a qty+price form and does a real quick-purchase, then drops the row', async () => {
    const STOCK_ITEM = {
      id: 'stock:i1', category: 'stock', severity: 'high',
      title: '⚠️ Onion khatam — reorder karo',
      action: {
        label: 'Add 11620 gms Onion', tool: 'tool_add_ingredient_stock',
        params: { ingredient_id: 'i1', quantity: 11620, unit: 'gms', ingredient_name: 'Onion' },
      },
    };
    // Initial load has the low-stock item; the refresh after restock does not.
    fetchAdvisor.mockResolvedValueOnce({ items: [STOCK_ITEM] }).mockResolvedValue({ items: [] });
    render(<AdvisorCard restaurantId="r1" />);

    // Tapping the nudge opens the form (does NOT one-tap) with the qty prefilled.
    await screen.findByText(/Onion khatam/);
    await userEvent.click(screen.getByText('Add 11620 gms Onion'));
    const qty = await screen.findByLabelText(/quantity to add/i);
    expect(qty).toHaveValue(11620);
    expect(confirmAdvisorAction).not.toHaveBeenCalled();

    // Enter a total paid + submit → quick-purchase with unitCost = total/qty, row removed.
    await userEvent.clear(qty);
    await userEvent.type(qty, '2000');
    await userEvent.type(screen.getByLabelText(/total price paid/i), '1000');
    await userEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(quickPurchaseStock).toHaveBeenCalledWith('r1', expect.objectContaining({
      ingredientId: 'i1', quantity: 2000, unitCost: 0.5,
    })));
    await waitFor(() => expect(screen.queryByText(/Onion khatam/)).not.toBeInTheDocument());
  });

});
