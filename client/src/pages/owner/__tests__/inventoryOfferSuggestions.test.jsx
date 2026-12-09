import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * BUG-020 (bug tracker): "AI Offer activation from Inventory" — "Go to
 * Inventory tab, click on activate button on AI Offer Suggestions. Expected:
 * AI Offers should be activated. Actual: Nothing is happening after clicking
 * Activate."
 *
 * Root cause: the activate POST's failure was swallowed with a bare
 * `catch { // silent }` — no error state, nothing rendered. Whatever the
 * server said (a 400, a plan gate, anything) never reached the screen, so a
 * failed activation looked identical to the button simply doing nothing.
 */
const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a) },
}));

import { InventoryOfferSuggestions } from '../InventoryPage.jsx';

const SUGGESTION = {
  trigger: 'slow_items', label: '20% off Cold Coffee', type: 'percentage', value: 20,
  duration_minutes: 120, item_ids: ['m1'], target_items: ['Cold Coffee'],
};

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockGet.mockResolvedValue({ data: { suggestions: [SUGGESTION] } });
});

describe('InventoryOfferSuggestions — Activate failure is no longer silent', () => {
  it('shows the server error message when activation fails, instead of nothing', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'Daily AI call limit reached' } } });
    render(<InventoryOfferSuggestions restaurantId="r1" />);
    await waitFor(() => expect(screen.getByText(/20% off Cold Coffee/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /activate/i }));

    await waitFor(() => expect(screen.getByText(/Daily AI call limit reached/)).toBeInTheDocument());
  });

  it('shows a generic message when the server gives no error detail', async () => {
    mockPost.mockRejectedValue(new Error('network down'));
    render(<InventoryOfferSuggestions restaurantId="r1" />);
    await waitFor(() => expect(screen.getByText(/20% off Cold Coffee/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /activate/i }));

    await waitFor(() => expect(screen.getByText(/could not activate/i)).toBeInTheDocument());
  });

  it('still activates normally and clears any prior error on success', async () => {
    mockPost.mockResolvedValue({ data: { offer_id: 'o1', code: 'RB_AI_X' } });
    render(<InventoryOfferSuggestions restaurantId="r1" />);
    await waitFor(() => expect(screen.getByText(/20% off Cold Coffee/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /activate/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      expect.stringContaining('/brain/offer-suggestions/activate'),
      expect.objectContaining({ label: '20% off Cold Coffee' }),
    ));
    expect(screen.queryByText(/could not activate/i)).not.toBeInTheDocument();
  });
});
