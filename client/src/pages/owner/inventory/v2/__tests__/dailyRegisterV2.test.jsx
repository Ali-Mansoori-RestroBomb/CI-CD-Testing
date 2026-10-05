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
import { render, screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

// Task 5: filters, headings, auto-close notice/summary, midnight rollover.
const reg = (over = {}) => ({
  date: '2026-09-29', status: 'draft', autoCloseTime: '03:00', autoClosedAt: null, autoSummary: null,
  locations: ['unassigned'],
  summary: { due: 3, total: 3, counted: 1, amber: 0, red: 1 },
  rows: [
    { ingredientId: 'a', name: 'Atta', unit: 'kg', location: 'unassigned', counted: null, expected: 5, band: null, varianceReason: null },
    { ingredientId: 'b', name: 'Butter', unit: 'kg', location: 'unassigned', counted: 1, expected: 3, variance: 2, variancePercent: null, band: 'red', varianceReason: null },
    { ingredientId: 'c', name: 'Cheese', unit: 'kg', location: 'unassigned', counted: null, expected: 2, band: null, varianceReason: null },
  ],
  ...over,
});

describe('DailyRegisterV2 — filters, headings, auto-close, rollover (Task 5)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('(a) hides the location heading when everything is in one location', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderScreen();
    await screen.findByText('Atta');
    expect(screen.queryByTestId('location-heading')).toBeNull();
  });

  it('(b) shows "No location" for unassigned when there are several locations', async () => {
    const d = reg({ locations: ['dry-store', 'unassigned'] });
    d.rows[0].location = 'dry-store';
    mockGet.mockResolvedValue({ data: d });
    renderScreen();
    await screen.findByText('Atta');
    expect(screen.getAllByTestId('location-heading').map((h) => h.textContent)).toEqual(['dry-store', 'No location']);
  });

  it('(c) filters and search narrow the list without changing the counts', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderScreen();
    await screen.findByText('Atta');
    await userEvent.click(screen.getByRole('button', { name: /^To count/ }));
    expect(screen.queryByText('Butter')).toBeNull();
    expect(screen.getByText('Atta')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Needs reason/ }));
    expect(screen.getByText('Butter')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search ingredients' }), 'chee');
    expect(screen.getByText('Cheese')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    // The progress line's "1" and "3" render in separate <span>s (tabular-nums
    // styling), so a single-node text match can't see "1 of 3" as one string —
    // assert on the progressbar's own values instead. Same intent as the
    // literal text match: filtering/searching never touches `data.summary`.
    const progress = screen.getByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '1');
    expect(progress).toHaveAttribute('aria-valuemax', '3');
  });

  it('(d) tells the operator when the day closes itself', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderScreen();
    expect(await screen.findByTestId('autoclose-note')).toHaveTextContent(
      'Closes automatically after 3:00 am — everything counted by then is applied.',
    );
  });

  it('(e) moves to the new day on focus once the outlet date has changed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-09-29T18:00:00Z')); // 23:30 IST on the 29th
    mockGet.mockResolvedValue({ data: reg() });
    renderScreen();
    await screen.findByText('Atta');
    expect(mockGet).toHaveBeenLastCalledWith(expect.stringContaining('/register/2026-09-29'));
    vi.setSystemTime(new Date('2026-09-29T19:00:00Z')); // 00:30 IST on the 30th
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith(expect.stringContaining('/register/2026-09-30')));
    expect(await screen.findByTestId('rolled-over-note')).toHaveTextContent(
      "Moved to today's register — yesterday's closes automatically.",
    );
    vi.useRealTimers();
  });

  const autoClosed = () => {
    const d = reg({
      status: 'submitted', autoClosedAt: '2026-09-29T21:45:00.000Z', // 03:15 IST — the sweep's real time, not the 03:00 setting
      autoSummary: { applied: 1, uncounted: 2, notExplained: 1 },
    });
    d.rows[1].varianceReason = 'not_explained';
    return d;
  };

  it('(f) an auto-closed day shows what happened, at the time it actually closed', async () => {
    mockGet.mockResolvedValue({ data: autoClosed() });
    renderScreen();
    expect(await screen.findByTestId('register-status')).toHaveTextContent('Closed automatically at 3:15 am');
    expect(screen.getByTestId('autoclose-summary')).toHaveTextContent('1 applied · 2 not counted · 1 not explained');
  });

  it('(f2) the close time is read in the outlet timezone', async () => {
    mockRestaurant = { ...mockRestaurant, settings: { timezone: 'America/New_York' } };
    mockGet.mockResolvedValue({ data: autoClosed() });
    renderScreen();
    expect(await screen.findByTestId('register-status')).toHaveTextContent('Closed automatically at 5:45 pm');
  });

  it('(g) each figure in the auto-close summary filters the list — spec §5', async () => {
    mockGet.mockResolvedValue({ data: autoClosed() });
    renderScreen();
    await screen.findByText('Atta');
    const summary = screen.getByTestId('autoclose-summary');

    await userEvent.click(within(summary).getByRole('button', { name: '2 not counted' }));
    expect(screen.getByText('Atta')).toBeInTheDocument();
    expect(screen.getByText('Cheese')).toBeInTheDocument();
    expect(screen.queryByText('Butter')).toBeNull();
    expect(screen.getByRole('button', { name: /^To count/ })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(within(summary).getByRole('button', { name: '1 applied' }));
    expect(screen.getByText('Butter')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    expect(screen.getByRole('button', { name: /^Done/ })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(within(summary).getByRole('button', { name: '1 not explained' }));
    expect(screen.getByText('Butter')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    expect(screen.queryByText('Cheese')).toBeNull();
    expect(screen.getByRole('button', { name: /^Needs reason/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('(h) Enter in one row\'s Count box moves focus to the next row\'s box', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderScreen();
    await screen.findByText('Atta');
    const atta = screen.getByLabelText('Counted Atta');
    atta.focus();
    fireEvent.keyDown(atta, { key: 'Enter' });
    expect(screen.getByLabelText('Counted Butter')).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText('Counted Butter'), { key: 'Enter' });
    expect(screen.getByLabelText('Counted Cheese')).toHaveFocus();
  });
});
