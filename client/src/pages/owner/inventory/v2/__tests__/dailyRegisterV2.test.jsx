/**
 * Daily register (v2).
 *
 * Assertions:
 *   1. Rows render grouped under location headings, in server order
 *   2. "Showing N of M" tells the operator the short list is deliberate
 *   3. Each row shows what it should be
 *   4. A loading state, and a server error surfaced
 *   5. The dark-flag 403 reads as "not switched on", not as a crash
 *   6. No emoji
 *   7. A closed (submitted) register disables its count inputs; a draft one
 *      leaves them enabled (Finding 10, whole-slice review)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

let mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: true } };
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';

// Deliberately adversarial to a client-side sort, in two independent ways —
// review finding: the original fixture's alphabetical locations and one-row
// groups meant a client bug re-sorting either axis would render identically
// and this test would stay green.
//   1. `locations` is NOT alphabetical ('walk-in' first). The server
//      (countDue.js + register.controller.js) always emits locations
//      alphabetically, so `[...data.locations].sort()` in the component would
//      be a no-op on real data — this fixture is the only thing that can
//      catch it.
//   2. 'walk-in' holds two rows, deliberately in NON-name order (Zinfandel
//      before Absinthe) — a component that sorted rows by name inside a
//      group would visibly reorder these two.
const PAYLOAD = {
  date: '2026-08-11',
  status: 'draft',
  rows: [
    { ingredientId: 'i1', name: 'Zinfandel', unit: 'bottle', location: 'walk-in', opening: 6, purchases: 0, theoretical: 1, expected: 5, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i2', name: 'Absinthe', unit: 'bottle', location: 'walk-in', opening: 3, purchases: 0, theoretical: 0.5, expected: 2.5, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i3', name: 'Gin', unit: 'litre', location: 'bar', opening: 4, purchases: 0, theoretical: 1, expected: 3, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i4', name: 'Atta', unit: 'kg', location: 'dry-store', opening: 20, purchases: 5, theoretical: 6, expected: 19, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i5', name: 'Paneer', unit: 'kg', location: 'dry-store', opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
  ],
  locations: ['walk-in', 'bar', 'dry-store'],
  summary: { due: 5, total: 187, counted: 0, amber: 0, red: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
  mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: true } };
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('DailyRegisterV2', () => {
  it('groups rows under location headings, in server order', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    // Group order: 'walk-in' first is NOT alphabetical — see the PAYLOAD
    // comment. A `[...data.locations].sort()` bug would render
    // ['bar', 'dry-store', 'walk-in'] instead and fail this line.
    const headings = screen.getAllByTestId('location-heading').map((h) => h.textContent);
    expect(headings).toEqual(['walk-in', 'bar', 'dry-store']);

    const barGroup = screen.getByTestId('location-group-bar');
    expect(within(barGroup).getByText('Gin')).toBeInTheDocument();
    expect(within(barGroup).queryByText('Paneer')).not.toBeInTheDocument();

    // Within-group order: 'walk-in' holds Zinfandel then Absinthe — NOT name
    // order. A component that sorted rows by name inside a group would flip
    // this pair and fail these two lines.
    const walkInGroup = screen.getByTestId('location-group-walk-in');
    const walkInItems = within(walkInGroup).getAllByRole('listitem');
    expect(walkInItems).toHaveLength(2);
    expect(walkInItems[0]).toHaveTextContent('Zinfandel');
    expect(walkInItems[1]).toHaveTextContent('Absinthe');
  });

  it('says how many of how many are showing, so a short list is not alarming', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 5 of 187'));
  });

  it('offers a way out of the short list — spec §5.4 "see all"', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: /see all/i });
    expect(link).toHaveAttribute('href', '/inventory/stock');
  });

  it('a missed day is read-only, labelled, and offers no action', async () => {
    // closeMissedRegisters marks a draft nobody submitted. It writes no stock,
    // so the screen must not imply otherwise — and must not offer Close or
    // Reopen on a day that was never counted.
    mockGet.mockResolvedValue({ data: { ...PAYLOAD, status: 'missed' } });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByTestId('register-status')).toHaveTextContent('Not counted');
    expect(screen.getByTestId('missed-note')).toHaveTextContent(/stock was not adjusted/i);
    screen.getAllByLabelText(/counted/i).forEach((el) => expect(el).toBeDisabled());
    expect(screen.queryByRole('button', { name: /close the day/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('hides what each ingredient should be until it has been counted', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.queryByTestId('expected-i5')).not.toBeInTheDocument();
  });

  it('shows what an ingredient should be once it carries a count', async () => {
    mockGet.mockResolvedValue({
      data: {
        ...PAYLOAD,
        rows: PAYLOAD.rows.map((r) => (r.ingredientId === 'i5'
          ? { ...r, counted: 4.5, variance: 0, variancePercent: 0, band: 'green' }
          : r)),
      },
    });
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('expected-i5')).toHaveTextContent('4.5'));
  });

  it('surfaces a server error', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'No register open for that date' } } });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No register open'));
  });

  it('reads a dark-flag 403 as not switched on', async () => {
    mockGet.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'The daily register is not switched on for this outlet' } },
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not switched on/i));
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('leaves every count input enabled while the register is still a draft', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    const inputs = screen.getAllByLabelText(/counted/i);
    expect(inputs.length).toBeGreaterThan(0);
    inputs.forEach((el) => expect(el).not.toBeDisabled());
  });

  it('disables every count input once the register is closed — Finding 10, whole-slice review', async () => {
    mockGet.mockResolvedValue({ data: { ...PAYLOAD, status: 'submitted' } });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    const inputs = screen.getAllByLabelText(/counted/i);
    expect(inputs.length).toBeGreaterThan(0);
    inputs.forEach((el) => expect(el).toBeDisabled());
  });

  // S5: the register's "today" is timezone ONLY — no businessDayStart — because
  // the server's register create check (register.controller.js, ymdInTZ) never
  // looks at businessDayStart either. Using businessToday() here would disagree
  // with the server it's checked against.
  describe('today is the outlet timezone, not the browser calendar (S5)', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('a 17:00 businessDayStart is ignored — the register still rolls at local midnight IST', async () => {
      mockRestaurant = { ...mockRestaurant, settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' } };
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-07T19:00:00Z')); // 00:30 IST on the 8th
      renderScreen();
      await waitFor(() => expect(mockGet).toHaveBeenCalled());
      expect(mockGet.mock.calls[0][0]).toContain('/register/2026-07-08');
    });

    it('a different outlet timezone gets its own local date', async () => {
      mockRestaurant = { ...mockRestaurant, settings: { timezone: 'America/New_York' } };
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-07-08T02:00:00Z')); // 22:00 the previous day in New York
      renderScreen();
      await waitFor(() => expect(mockGet).toHaveBeenCalled());
      expect(mockGet.mock.calls[0][0]).toContain('/register/2026-07-07');
    });
  });
});
