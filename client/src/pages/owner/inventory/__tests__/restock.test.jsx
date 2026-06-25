/**
 * TDD test: Restock screen — Task 4
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - api/inventory.js: getUnifiedInventory → 3 below-par items (one OUT,
 *     one LOW with suggestedMinimumStock, one LOW without); acceptSuggestedPar
 *     and acceptAllSuggestedPars resolve.
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *
 * Assertions:
 *   1. Below-par list shows each item's name, current stock vs par, and deficit
 *   2. "Accept suggested par" (single) calls acceptSuggestedPar for that item
 *   3. Bulk "Accept all" banner appears when ≥1 item has minimumStock 0 + suggestion
 *   4. "Accept all" calls acceptAllSuggestedPars(rid, true)
 *   5. "Start order" calls navigate('/inventory/order', { state: { prefillItems: [...] } })
 *      with the low+out items mapped to { ingredientId, name, qty }
 *   6. No emoji in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockGetUnifiedInventory = vi.fn();
const mockAcceptSuggestedPar = vi.fn(() => Promise.resolve({ data: {} }));
const mockAcceptAllSuggestedPars = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/inventory.js', () => ({
  getUnifiedInventory: (...args) => mockGetUnifiedInventory(...args),
  acceptSuggestedPar: (...args) => mockAcceptSuggestedPar(...args),
  acceptAllSuggestedPars: (...args) => mockAcceptAllSuggestedPars(...args),
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
    plan: { tier: 'growth', isActive: true },
  }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

// Item 1: OUT (currentStock 0) — no suggestion
const ITEM_OUT = {
  _id: 'ing-1',
  name: 'Tomato Puree',
  unit: 'kg',
  currentStock: 0,
  minimumStock: 5,
  suggestedMinimumStock: null,
};

// Item 2: LOW with suggestedMinimumStock + minimumStock is 0 → triggers bulk banner
const ITEM_LOW_WITH_SUGGESTION = {
  _id: 'ing-2',
  name: 'Chicken Breast',
  unit: 'kg',
  currentStock: 2,
  minimumStock: 0,       // no par set → qualifies for bulk Accept all
  suggestedMinimumStock: 8,
};

// Item 3: LOW without suggestion
const ITEM_LOW_NO_SUGGESTION = {
  _id: 'ing-3',
  name: 'Rock Salt',
  unit: 'g',
  currentStock: 100,
  minimumStock: 500,
  suggestedMinimumStock: null,
};

const MOCK_UNIFIED = {
  data: {
    ingredients: [ITEM_OUT, ITEM_LOW_WITH_SUGGESTION, ITEM_LOW_NO_SUGGESTION],
    preparations: [],
    summary: {
      belowPar: 3,
      expiring: 0,
    },
  },
};

/* ─── import under test (after mocks) ───────────────────────────────────── */

import Restock from '../Restock.jsx';

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUnifiedInventory.mockResolvedValue(MOCK_UNIFIED);
  mockAcceptSuggestedPar.mockResolvedValue({ data: {} });
  mockAcceptAllSuggestedPars.mockResolvedValue({ data: {} });
});

/* ─── tests ─────────────────────────────────────────────────────────────── */

describe('Restock', () => {
  it('shows below-par items with name, current vs par, and deficit', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Tomato Puree')).toBeDefined();
    });

    // All three names visible
    expect(screen.getByText('Chicken Breast')).toBeDefined();
    expect(screen.getByText('Rock Salt')).toBeDefined();

    // Current vs par figures should be in the document
    const bodyText = document.body.textContent;
    // ITEM_OUT: current=0 par=5 deficit=5
    expect(bodyText).toContain('0');
    expect(bodyText).toContain('5');
    // ITEM_LOW_NO_SUGGESTION: deficit = 500-100=400
    expect(bodyText).toContain('400');
  });

  it('OUT item shows an OUT badge and LOW item shows a LOW badge', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Tomato Puree')).toBeDefined();
    });
    expect(screen.getByText('OUT')).toBeDefined();
    expect(screen.getAllByText('LOW').length).toBeGreaterThanOrEqual(1);
  });

  it('Accept suggested par (single) calls acceptSuggestedPar with rid + ingredientId', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Chicken Breast')).toBeDefined();
    });

    // Only ITEM_LOW_WITH_SUGGESTION has a suggestedMinimumStock → single Accept btn
    const acceptBtn = screen.getByRole('button', { name: /accept suggested par/i });
    fireEvent.click(acceptBtn);

    await waitFor(() => {
      expect(mockAcceptSuggestedPar).toHaveBeenCalledWith('rest-1', 'ing-2');
    });
  });

  it('bulk Accept all banner appears when ≥1 item has minimumStock 0 + suggestion', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Chicken Breast')).toBeDefined();
    });
    // Banner should mention "Accept all" or similar CTA
    expect(screen.getByRole('button', { name: /accept all/i })).toBeDefined();
  });

  it('Accept all calls acceptAllSuggestedPars(rid, true)', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Chicken Breast')).toBeDefined();
    });

    const acceptAllBtn = screen.getByRole('button', { name: /accept all/i });
    fireEvent.click(acceptAllBtn);

    await waitFor(() => {
      expect(mockAcceptAllSuggestedPars).toHaveBeenCalledWith('rest-1', true);
    });
  });

  it('Start order calls navigate to /inventory/order with prefillItems state', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Tomato Puree')).toBeDefined();
    });

    const startOrderBtn = screen.getByRole('button', { name: /start order/i });
    fireEvent.click(startOrderBtn);

    expect(mockNavigate).toHaveBeenCalledWith(
      '/inventory/order',
      expect.objectContaining({
        state: expect.objectContaining({
          prefillItems: expect.arrayContaining([
            expect.objectContaining({ ingredientId: 'ing-1', name: 'Tomato Puree' }),
            expect.objectContaining({ ingredientId: 'ing-2', name: 'Chicken Breast' }),
            expect.objectContaining({ ingredientId: 'ing-3', name: 'Rock Salt' }),
          ]),
        }),
      })
    );
  });

  it('prefillItems contains qty = deficit (par - current, min 1)', async () => {
    render(<Restock />);
    await waitFor(() => {
      expect(screen.getByText('Tomato Puree')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /start order/i }));

    const call = mockNavigate.mock.calls[0];
    const prefillItems = call[1].state.prefillItems;

    const tomatoItem = prefillItems.find((i) => i.ingredientId === 'ing-1');
    const saltItem = prefillItems.find((i) => i.ingredientId === 'ing-3');

    // Tomato: par 5 - current 0 = 5
    expect(tomatoItem.qty).toBe(5);
    // Salt: par 500 - current 100 = 400
    expect(saltItem.qty).toBe(400);
  });

  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<Restock />);
    await waitFor(() => screen.getByText('Tomato Puree'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
