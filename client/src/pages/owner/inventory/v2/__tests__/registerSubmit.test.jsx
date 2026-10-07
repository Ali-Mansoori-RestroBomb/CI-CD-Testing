/**
 * Closing and reopening the register.
 *
 * Assertions:
 *   1. Submit is blocked until everything due is counted, and says why
 *   2. Submit posts and reloads — proven by the reload actually landing on
 *      screen (a second, changed GET response), not just by the POST firing.
 *      A `close()` that posts but never calls `load()` again would still
 *      satisfy "the POST fired with the right URL"; it would not satisfy this.
 *   3. A server refusal (missing reason) is surfaced, and the register
 *      genuinely stays open — Submit is still there afterward, not Reopen.
 *      Checking only that the alert text appears doesn't rule out a buggy
 *      handler that shows the error but also flips local state to submitted.
 *   4. A submitted register shows Reopen instead of Submit
 *   5. Reopen shows only for an owner
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...a) => mockPost(...a),
  },
}));

let mockRestaurant = { _id: 'rest-1', flags: { inventoryV2: true, dailyRegisterV2: true }, role: 'owner' };
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

const mockUser = { role: 'owner' };
vi.mock('../../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';
import RegisterSubmitBar from '../RegisterSubmitBar.jsx';

const row = (over = {}) => ({
  ingredientId: 'i1', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5,
  counted: null, variance: null, variancePercent: null, band: null,
  varianceReason: null, varianceNote: null, ...over,
});

const payload = (over = {}) => ({
  date: '2026-08-11', status: 'draft',
  rows: [row()], locations: ['walk-in'],
  summary: { due: 1, total: 187, counted: 0, amber: 0, red: 0 },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUser.role = 'owner';
  mockGet.mockResolvedValue({ data: payload() });
  mockPost.mockResolvedValue({ data: { ok: true } });
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('closing the register', () => {
  it('will not submit with nothing counted at all, and says so', async () => {
    // Spec D7: an uncounted row alone no longer disables Close once something
    // is counted — but with ZERO counts (this fixture) there is nothing an
    // owner/manager confirm or a cashier redirect could usefully do, so the
    // button stays disabled and the bar says why.
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /close the day/i })).toBeDisabled();
    // The bar names the BLOCKER, not the progress — progress has its own bar at
    // the top of the screen, and saying "0 of 1" in both places told the
    // operator how far along they were twice and what to do about it never.
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('Count at least one item to close the day');
  });

  it('submits once everything is counted, and reloads the now-submitted register', async () => {
    const counted = payload({
      rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
      summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
    });
    // First GET (initial load) returns the fully-counted draft; second GET
    // (the reload `close()` triggers after a successful POST) returns the
    // now-submitted register. If the implementation never re-fetches, the
    // mock queue is never drained past the first entry and the screen keeps
    // showing Submit instead of Reopen — that's what this test would catch.
    mockGet
      .mockResolvedValueOnce({ data: counted })
      .mockResolvedValueOnce({ data: { ...counted, status: 'submitted' } });

    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /close the day/i })).toBeEnabled());

    // The screen derives its working date from the browser's own clock
    // (`todayKey()` in DailyRegisterV2.jsx), not from `payload.date` — so the
    // date segment in the GET it fired on mount is the one it will also post
    // to. Deriving the expected submit URL from that first GET, rather than
    // hardcoding a calendar date, keeps this assertion true on every day the
    // suite runs instead of only the one day a hardcoded literal would name.
    const initialGetUrl = mockGet.mock.calls[0][0];

    fireEvent.click(screen.getByRole('button', { name: /close the day/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][0]).toBe(`${initialGetUrl}/submit`);

    // Proves the reload actually happened and its result reached the screen.
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /close the day/i })).not.toBeInTheDocument();
  });

  it('an unexplained AMBER row is not submitted — Close jumps to the reason instead', async () => {
    // requiresReason() in server/src/services/v2/variance.js is amber OR red, and
    // submitRegister refuses on it. Spec D7 keeps a missing reason as the one
    // blocker that is always fixed first, for every role — but it is now a
    // redirect (onJumpToReason), not a disabled button, because count-completeness
    // alone must not disable Close once something is counted.
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({ counted: 4.3, variance: 0.2, variancePercent: 4.4, band: 'amber' })],
        summary: { due: 1, total: 187, counted: 1, amber: 1, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /close the day/i })).toBeEnabled();
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('1 row needs a reason');
    fireEvent.click(screen.getByRole('button', { name: /close the day/i }));
    expect(mockPost).not.toHaveBeenCalled();
    // The register itself is unchanged — no confirm dialog, still offering Close.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /close the day/i })).toBeInTheDocument();
  });

  it('surfaces a server refusal and leaves the register genuinely open', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({
          counted: 4, variance: 0.5, variancePercent: 6.7, band: 'red', varianceReason: 'wastage',
        })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 1 },
      }),
    });
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Someone else reopened this register' } } });

    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /close the day/i })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /close the day/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Someone else reopened this register'));
    // The register itself must still be open — Submit still offered, not
    // silently swapped for Reopen by a handler that updates local state
    // regardless of what the server actually did.
    expect(screen.getByRole('button', { name: /close the day/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('a closed register offers Reopen, not Submit', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /close the day/i })).not.toBeInTheDocument();
  });

  it('a manager is not offered Reopen', async () => {
    mockUser.role = 'manager';
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});

/**
 * Close is usable once anything is counted (spec D7) — unit tests against
 * RegisterSubmitBar directly, one confirm/redirect path per role.
 */
describe('RegisterSubmitBar — close is always usable, the right answer per role', () => {
  const rowsOf = (spec) => spec.map(([id, counted, band = null, varianceReason = null]) => ({ ingredientId: id, name: id, counted, band, varianceReason }));
  const bar = (over = {}) => {
    const props = {
      status: 'draft', busy: false, isOwner: true, role: 'owner',
      onSubmit: vi.fn(), onReopen: vi.fn(), onJumpToReason: vi.fn(), onJumpToUncounted: vi.fn(),
      ...over,
    };
    const rows = props.rows || rowsOf([['a', 1], ['b', null]]);
    const summary = { due: rows.length, counted: rows.filter((r) => r.counted !== null).length };
    render(<RegisterSubmitBar {...props} rows={rows} summary={summary} />);
    return props;
  };

  it('(n) is enabled with at least one count, and an owner gets a confirm for the rest', async () => {
    const p = bar();
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('1 not counted — they keep their current stock and stay due tomorrow. Close anyway?');
    await userEvent.click(screen.getByRole('button', { name: 'Close anyway' }));
    expect(p.onSubmit).toHaveBeenCalledWith({ allowUncounted: true });
  });

  it('(o) a manager gets the same confirm; Cancel closes nothing', async () => {
    const p = bar({ role: 'manager', isOwner: false });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(o2) Escape closes the confirm without submitting — SheetShell chrome, not a hand-rolled overlay', async () => {
    const p = bar();
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('(p) a cashier is pointed at the uncounted rows instead', async () => {
    const p = bar({ role: 'cashier', isOwner: false });
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('1 still to count — an owner or manager can close with items uncounted');
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(p.onJumpToUncounted).toHaveBeenCalled();
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('(q) a missing reason jumps to it, for everyone, before anything else', async () => {
    const p = bar({ rows: rowsOf([['a', 1, 'red'], ['b', null]]) });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(p.onJumpToReason).toHaveBeenCalled();
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(r) nothing counted: disabled', () => {
    bar({ rows: rowsOf([['a', null]]) });
    expect(screen.getByRole('button', { name: 'Close the day' })).toBeDisabled();
  });

  it('(s) everything counted and explained: closes straight away, no confirm', async () => {
    const p = bar({ rows: rowsOf([['a', 1], ['b', 2, 'amber', 'wastage']]) });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onSubmit).toHaveBeenCalledWith({ allowUncounted: false });
  });
});
