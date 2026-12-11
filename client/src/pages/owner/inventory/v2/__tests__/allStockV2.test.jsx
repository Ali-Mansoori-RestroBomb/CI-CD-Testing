/**
 * All stock (v2) — the home list.
 *
 * Assertions:
 *   1. Rows render in the order the server returned them — no client re-sort
 *   2. The Low-or-out summary reflects the server's counts
 *   3. Search filters by name and reports "Showing N of M"
 *   4. A mix is marked; a bought ingredient is not
 *   5. Tapping a row opens the action sheet for that row
 *   6. No emoji in rendered output
 *   7. A successful Count it save shows its confirmation in the MOUNTED app,
 *      without the sheet closing itself (Finding 1 of the whole-branch
 *      review — the isolated sheet suites cannot catch this, because they
 *      render the sheet directly rather than through AllStockV2's own
 *      onSaved/onChanged wiring)
 *   8. Links to Order supplies, Recipes & mixes and Reports point at the
 *      right routes (fix round 1, Finding I1 — /inventory no longer links
 *      here since Slice 8a's redirect, so this screen is the only remaining
 *      path to those three)
 *   9. Daily register is gated on `restaurant.flags.dailyRegisterV2` — same
 *      condition as the sidebar and `DailyStockGate` (fix round 2, Finding
 *      I1). Absent the flag, `/daily-stock` is a dead link on every real v2
 *      outlet, so the nav must not offer it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
const mockPost = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

let mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true } };
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

// Deliberately three rows share the 'low' status (Curd, Atta, Paneer). With
// only one row per status (as an earlier version of this fixture had), that
// row's position is fixed by status alone and no secondary key is ever
// exercised — so a bug that reimplements "sort by status, then by name"
// (the exact rule in AllStockV2.jsx's own header comment) would reproduce a
// one-row-per-status fixture's order by accident and pass undetected. Here,
// stock/par/cost/value/name are all chosen so that neither a plain sort by
// any single field (ascending or descending) NOR a status-primary sort with
// any of those fields as a secondary key (ascending or descending — 20
// combinations total) reproduces the server-given order below. Verified by
// script; see task-9-report.md's "Finding A fix" section for the full
// derivation and output.
const ROWS = [
  { _id: 'i1', name: 'Rice', unit: 'kg', kind: 'bought', stock: 0, par: 3, cost: 60, status: 'out', value: 0, location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false },
  { _id: 'i4', name: 'Curd', unit: 'kg', kind: 'bought', stock: 9, par: 6, cost: 90, status: 'low', value: 810, location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
  { _id: 'i5', name: 'Atta', unit: 'kg', kind: 'bought', stock: 2, par: 15, cost: 20, status: 'low', value: 40, location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false },
  { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 15, par: 2, cost: 300, status: 'low', value: 4500, location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
  { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 5, par: 4, cost: 40, status: 'ok', value: 200, location: 'prep-line', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
];

const PAYLOAD = {
  rows: ROWS,
  summary: { total: 5, outCount: 1, lowCount: 3, valueOnShelf: 5550 },
};

import AllStockV2 from '../AllStockV2.jsx';

// AllStockV2 links to Daily register / Order supplies / Recipes & mixes /
// Reports (fix round 1, Finding I1) via react-router's <Link>, which needs a
// Router ancestor or useHref() throws — every render in this file goes
// through this helper instead of bare render(<AllStockV2 />).
function renderScreen() {
  return render(
    <MemoryRouter>
      <AllStockV2 />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
  mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true } };
});

describe('AllStockV2', () => {
  it('renders rows in the server order', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    const names = screen.getAllByTestId('stock-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Rice', 'Curd', 'Atta', 'Paneer', 'Sambar']);
  });

  it('shows the low-or-out summary from the server', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('summary-out')).toHaveTextContent('1'));
    expect(screen.getByTestId('summary-low')).toHaveTextContent('3');
  });

  it('filters by name, preserving server order, and reports how many of how many are showing', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    // 'e' matches Rice and Paneer only — Curd, Atta and Sambar have no 'e' —
    // so this exercises a real filter (2 of 5), not a vacuous one. Server
    // order for this pair is Rice-then-Paneer, which is the *opposite* of
    // alphabetical (Paneer < Rice) — so a filter implementation that
    // (re)sorts by name inside the filter branch, rather than only
    // filtering, would flip the order and this assertion would catch it
    // even though the earlier "server order" test (a full, no-filter
    // render) could not.
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'e' } });

    expect(screen.queryByText('Sambar')).not.toBeInTheDocument();
    expect(screen.queryByText('Curd')).not.toBeInTheDocument();
    expect(screen.queryByText('Atta')).not.toBeInTheDocument();
    const names = screen.getAllByTestId('stock-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Rice', 'Paneer']);
    expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 2 of 5');
  });

  it('marks a mix and leaves a bought ingredient unmarked', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Sambar')).toBeInTheDocument());
    expect(screen.getByTestId('kind-badge-i3')).toHaveTextContent(/mix/i);
    expect(screen.queryByTestId('kind-badge-i2')).not.toBeInTheDocument();
  });

  it('opens the action sheet for the row that was tapped', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('stock-row-i2'));

    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent('Paneer');
    expect(screen.getByRole('button', { name: /count it/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add stock/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log waste/i })).toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('drives Count it through a successful save and shows the confirmation in the mounted tree, without the sheet closing itself', async () => {
    mockPost.mockResolvedValueOnce({ data: { was: 15, now: 14, delta: -1, unit: 'kg' } });

    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('stock-row-i2'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /count it/i }));

    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '14' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    // Before the fix, AllStockV2 wired onChanged to close-and-reload in the
    // same handler the sheet calls on success, so this node could never
    // render in the real app — only in the isolated sheet suite, which
    // passes its own onChanged={noop} and never wires AllStockV2 at all.
    const result = await screen.findByTestId('count-result');
    expect(result).toHaveTextContent('15 → 14 kg');

    // The dialog must still be mounted — a successful save must not close
    // the sheet on its own; the operator dismisses it.
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // The list behind the sheet was told to reload — proof onSaved actually
    // reached AllStockV2's handler and did real work, not a no-op prop.
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  });

  it('links to Order supplies, Recipes & mixes and Reports', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());

    expect(screen.getByRole('link', { name: 'Order supplies' })).toHaveAttribute('href', '/inventory/order');
    expect(screen.getByRole('link', { name: 'Recipes & mixes' })).toHaveAttribute('href', '/inventory/recipes');
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/inventory/reports');

    // Not Packaging — spec §5.2 folds it into Recipes & mixes as a tab, it
    // isn't a separate destination.
    expect(screen.queryByRole('link', { name: /packaging/i })).not.toBeInTheDocument();
  });

  it('does not link to Daily register when `dailyRegisterV2` is off (fix round 2, Finding I1)', async () => {
    mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: false } };
    renderScreen();
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());

    expect(screen.queryByRole('link', { name: 'Daily register' })).not.toBeInTheDocument();
  });

  it('links to Daily register once `dailyRegisterV2` is on (fix round 2, Finding I1)', async () => {
    mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: true } };
    renderScreen();
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());

    expect(screen.getByRole('link', { name: 'Daily register' })).toHaveAttribute('href', '/daily-stock');
  });
});

describe('AllStockV2 — suggested par (S13)', () => {
  const PAR_ROWS = [
    { _id: 'p1', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 0, cost: 300, status: 'ok', value: 1200,
      location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false,
      suggestedPar: 6, suggestedParAt: '2026-09-26T20:30:00Z', suggestedParBasis: '1.5 kg/day × 3 days × 1.2' },
    { _id: 'p2', name: 'Rice', unit: 'kg', kind: 'bought', stock: 9, par: 5, cost: 60, status: 'ok', value: 540,
      location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false,
      suggestedPar: 5, suggestedParAt: '2026-09-26T20:30:00Z', suggestedParBasis: 'x' },
    { _id: 'p3', name: 'Salt', unit: 'kg', kind: 'bought', stock: 2, par: 0, cost: 20, status: 'ok', value: 40,
      location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false,
      suggestedPar: null, suggestedParAt: null, suggestedParBasis: null },
  ];
  const PAR_PAYLOAD = { rows: PAR_ROWS, summary: { total: 3, outCount: 0, lowCount: 0, valueOnShelf: 1780 } };
  const WITH_PAR = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true },
    plan: { tier: 'starter', isActive: true, featureOverrides: { brainSuggestedPar: true } } };

  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockGet.mockResolvedValue({ data: PAR_PAYLOAD });
    mockPost.mockResolvedValue({ data: { accepted: 1 } });
  });

  it('P1: shows nothing when the plan lacks brainSuggestedPar', async () => {
    mockRestaurant = { _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true },
      plan: { tier: 'starter', isActive: true } };
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.queryByText(/suggested par/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use suggested pars' })).toBeNull();
  });

  it('P2: hints the suggestion on a row only when it differs from par', async () => {
    mockRestaurant = WITH_PAR;
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.getByTestId('suggested-par-p1').textContent).toBe('suggested par 6');
    expect(screen.queryByTestId('suggested-par-p2')).toBeNull(); // equals par
    expect(screen.queryByTestId('suggested-par-p3')).toBeNull(); // no suggestion
  });

  it('P3: bulk banner counts only unset ingredients with a suggestion, and accepting reloads', async () => {
    mockRestaurant = WITH_PAR;
    renderScreen();
    await screen.findByText('Paneer');
    expect(screen.getByTestId('par-banner').textContent).toContain('1 ingredient has no par');

    fireEvent.click(screen.getByRole('button', { name: 'Use suggested pars' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/restaurants/rest-1/inventory/v2/ingredients/accept-suggested-pars', { onlyUnset: true }));
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Par set on 1 ingredient.')).toBeTruthy();
  });

  it('P4: a failed bulk accept shows the server error and keeps the banner', async () => {
    mockRestaurant = WITH_PAR;
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Plan upgrade required' } } });
    renderScreen();
    await screen.findByText('Paneer');
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested pars' }));
    expect(await screen.findByText('Plan upgrade required')).toBeTruthy();
    expect(screen.getByTestId('par-banner')).toBeTruthy();
  });
});
