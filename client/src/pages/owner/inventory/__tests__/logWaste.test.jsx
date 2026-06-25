/**
 * TDD test: Log Waste screen — Task 8
 *
 * Mocks:
 *   - react-router-dom: useNavigate
 *   - axios (axiosInstance): GET /inventory/waste → { logs: [...] };
 *                             GET /inventory/ingredients → [...];
 *                             POST /inventory/waste → {}
 *   - context/RestaurantContext.jsx: useRestaurant returns minimal restaurant
 *
 * Assertions:
 *   1. The waste list renders rows with date/ingredient/qty/reason/loggedBy/notes
 *   2. The form submits { ingredientId, quantity, reason, notes } to /inventory/waste
 *   3. reason defaults to 'spoilage'
 *   4. No emoji characters in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/* ─── mocks ──────────────────────────────────────────────────────────────── */

const mockNavigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

const mockGet = vi.fn();
const mockPost = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
  },
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'rest-1',
    name: 'Test Cafe',
    flags: {},
  }),
}));

/* ─── test data ──────────────────────────────────────────────────────────── */

const MOCK_LOGS = [
  {
    _id: 'log-1',
    ingredientId: { name: 'Tomato Puree', unit: 'kg' },
    quantity: 2,
    unit: 'kg',
    reason: 'spoilage',
    loggedByName: 'Ravi Kumar',
    notes: 'Left overnight',
    createdAt: '2026-06-18T10:00:00.000Z',
  },
  {
    _id: 'log-2',
    ingredientId: { name: 'Chicken Breast', unit: 'kg' },
    ingredientName: 'Chicken Breast',
    quantity: 0.5,
    unit: 'kg',
    reason: 'cooking_error',
    loggedByName: null,
    notes: '',
    createdAt: '2026-06-17T12:00:00.000Z',
  },
];

const MOCK_INGREDIENTS = [
  { _id: 'ing-1', name: 'Tomato Puree', unit: 'kg' },
  { _id: 'ing-2', name: 'Chicken Breast', unit: 'kg' },
];

/* ─── setup ──────────────────────────────────────────────────────────────── */

beforeEach(() => {
  mockNavigate.mockClear();
  mockPost.mockClear();
  mockGet.mockImplementation((url) => {
    if (url.includes('/inventory/waste')) {
      return Promise.resolve({ data: { logs: MOCK_LOGS } });
    }
    if (url.includes('/inventory/ingredients')) {
      return Promise.resolve({ data: MOCK_INGREDIENTS });
    }
    return Promise.reject(new Error(`Unexpected GET: ${url}`));
  });
});

/* ─── test subject (imported after mocks) ────────────────────────────────── */

import LogWaste from '../LogWaste.jsx';

/* ─── tests ──────────────────────────────────────────────────────────────── */

describe('LogWaste — waste list', () => {
  it('renders a row for each waste log entry', async () => {
    render(<LogWaste />);
    await waitFor(() => {
      expect(screen.getByText('Tomato Puree')).toBeDefined();
      expect(screen.getByText('Chicken Breast')).toBeDefined();
    });
  });

  it('shows the reason label in a badge', async () => {
    render(<LogWaste />);
    await waitFor(() => {
      expect(screen.getByText('Spoilage')).toBeDefined();
      expect(screen.getByText('Cooking Error')).toBeDefined();
    });
  });

  it('shows loggedBy when present, dash when absent', async () => {
    render(<LogWaste />);
    await waitFor(() => {
      expect(screen.getByText('Ravi Kumar')).toBeDefined();
      // second log has no loggedByName
      expect(screen.getByText('—')).toBeDefined();
    });
  });

  it('shows "No waste logged yet" when list is empty', async () => {
    mockGet.mockImplementation((url) => {
      if (url.includes('/inventory/waste')) return Promise.resolve({ data: { logs: [] } });
      if (url.includes('/inventory/ingredients')) return Promise.resolve({ data: [] });
      return Promise.reject(new Error(`Unexpected GET: ${url}`));
    });
    render(<LogWaste />);
    await waitFor(() => {
      expect(screen.getByText(/no waste logged yet/i)).toBeDefined();
    });
  });
});

describe('LogWaste — form', () => {
  it('opens the log form when "Log Waste" button is clicked', async () => {
    render(<LogWaste />);
    await waitFor(() => screen.getByText('Tomato Puree'));
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));
    await waitFor(() => {
      // ingredient select should now be visible
      expect(screen.getByLabelText(/ingredient/i)).toBeDefined();
    });
  });

  it('reason field defaults to Spoilage', async () => {
    render(<LogWaste />);
    await waitFor(() => screen.getByText('Tomato Puree'));
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));
    await waitFor(() => {
      const reasonSelect = screen.getByLabelText(/reason/i);
      expect(reasonSelect.value).toBe('spoilage');
    });
  });

  it('submits { ingredientId, quantity, reason, notes } to POST /inventory/waste', async () => {
    render(<LogWaste />);
    await waitFor(() => screen.getByText('Tomato Puree'));

    // open form
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));
    await waitFor(() => screen.getByLabelText(/ingredient/i));

    // fill ingredient
    fireEvent.change(screen.getByLabelText(/ingredient/i), {
      target: { value: 'ing-1' },
    });
    // fill quantity
    fireEvent.change(screen.getByLabelText(/quantity/i), {
      target: { value: '3' },
    });
    // reason stays at default spoilage, change to breakage
    fireEvent.change(screen.getByLabelText(/reason/i), {
      target: { value: 'breakage' },
    });
    // notes
    fireEvent.change(screen.getByLabelText(/notes/i), {
      target: { value: 'Dropped container' },
    });

    // submit
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        expect.stringContaining('/inventory/waste'),
        expect.objectContaining({
          ingredientId: 'ing-1',
          quantity: '3',
          reason: 'breakage',
          notes: 'Dropped container',
        })
      );
    });
  });
});

describe('LogWaste — no emoji', () => {
  it('contains no emoji characters in rendered output', async () => {
    const { container } = render(<LogWaste />);
    await waitFor(() => screen.getByText('Tomato Puree'));
    const emojiRe = /[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
    expect(emojiRe.test(container.textContent)).toBe(false);
  });
});
