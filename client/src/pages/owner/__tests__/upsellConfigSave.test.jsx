// BUG-002: UpsellConfig.jsx (the Waiter Upsell "priority items" picker) used to
// save `upsell: { priorityItemIds }` only — no other upsell fields — which
// (before the server-side fix in restaurant.controller.js) silently reset
// enabled/aggressiveness/maxSuggestionsPerOrder/excludedItemIds/customPairings
// set on the main Upsell Settings screen. This confirms the client now spreads
// the existing upsell object first, same as UpsellSection.jsx already does.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/menu/items')) return Promise.resolve({ data: [{ _id: 'm1', name: 'Fries', price: 99, category: 'Sides' }] });
      if (url.includes('/menu/categories')) return Promise.resolve({ data: ['Sides'] });
      return Promise.resolve({ data: null });
    }),
    patch: vi.fn(() => Promise.resolve({ data: { settings: { upsell: { priorityItemIds: ['m1'] } } } })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

const RESTAURANT = {
  _id: 'r1',
  settings: {
    upsell: {
      enabled: true,
      aggressiveness: 'active',
      maxSuggestionsPerOrder: 4,
      excludedItemIds: ['ex1'],
      customPairings: [{ triggerItemId: 't1', suggestItemId: 's1' }],
      priorityItemIds: [],
    },
  },
};

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => RESTAURANT,
}));

import axios from '../../../api/axiosInstance.js';
import UpsellConfig from '../UpsellConfig.jsx';

describe('UpsellConfig — save preserves existing upsell settings (BUG-002)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('sends the full existing upsell object alongside the updated priorityItemIds, not just priorityItemIds', async () => {
    render(<MemoryRouter><UpsellConfig /></MemoryRouter>);

    await waitFor(() => expect(screen.getAllByText('Sides').length).toBeGreaterThan(0));

    // Save with no selection change — the point of this test is that the
    // OTHER upsell fields (set on the separate Upsell Settings screen) are
    // not wiped by this screen's save, regardless of what it does with
    // priorityItemIds itself.
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    const [, body] = axios.patch.mock.calls[0];
    expect(body.settings.upsell.enabled).toBe(true);
    expect(body.settings.upsell.aggressiveness).toBe('active');
    expect(body.settings.upsell.maxSuggestionsPerOrder).toBe(4);
    expect(body.settings.upsell.excludedItemIds).toEqual(['ex1']);
    expect(body.settings.upsell.customPairings).toEqual([{ triggerItemId: 't1', suggestItemId: 's1' }]);
  });
});
