// client/src/pages/superadmin/__tests__/RestaurantsPage.pageReset.test.jsx
//
// Ledger item 15: RestaurantsPage's ref-guarded effect resets to page 1 when a
// filter (or the debounced search term) changes, without double-fetching —
// the subtlest logic in the branch, verified only by a throwaway manual probe
// before this test. The same ref-guard pattern is duplicated in
// PaymentsPage.jsx, so a regression here is the shape of bug most likely to
// resurface there too.
//
//   const prevFiltersRef = useRef(filters);
//   useEffect(() => {
//     if (prevFiltersRef.current !== filters) {
//       prevFiltersRef.current = filters;
//       if (page !== 1) { setPage(1); return; }   // skip fetching with a stale page
//     }
//     fetchRestaurants();
//   }, [filters, page]);
//
// Covers: (1) changing a filter while on page 3 issues exactly one fetch, with
// page=1 — not a fetch for page 3 with the new filter, then a second fetch for
// page 1. (2) changing only the page issues exactly one fetch with the new page.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockAxiosGet = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockAxiosGet(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import RestaurantsPage from '../RestaurantsPage.jsx';

function paramsOf(call) {
  return call[1]?.params;
}

async function goToPage(targetPage) {
  for (let p = 1; p < targetPage; p++) {
    const nextBtn = screen.getByRole('button', { name: 'Next' });
    fireEvent.click(nextBtn);
    // eslint-disable-next-line no-await-in-loop
    await waitFor(() => {
      expect(paramsOf(mockAxiosGet.mock.calls.at(-1))?.page).toBe(p + 1);
    });
  }
}

describe('RestaurantsPage — page-reset-on-filter-change effect', () => {
  beforeEach(() => {
    mockAxiosGet.mockReset().mockResolvedValue({ data: { items: [], total: 500 } });
  });

  it('changing a filter while on page 3 issues exactly one fetch, with page=1', async () => {
    render(<MemoryRouter><RestaurantsPage /></MemoryRouter>);

    // Initial load, page 1.
    await waitFor(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));
    expect(paramsOf(mockAxiosGet.mock.calls[0])).toMatchObject({ page: 1 });

    // Walk forward to page 3 (two "Next" clicks, one fetch each).
    await goToPage(3);
    expect(mockAxiosGet).toHaveBeenCalledTimes(3);
    expect(paramsOf(mockAxiosGet.mock.calls[2])).toMatchObject({ page: 3 });

    mockAxiosGet.mockClear();

    // Change a filter — the select whose placeholder option reads "Status".
    const statusSelect = screen.getByDisplayValue('Status');
    fireEvent.change(statusSelect, { target: { value: 'active' } });

    // Give the ref-guarded effect's two render passes (reset page -> fetch) a
    // moment to settle, then assert exactly one network call landed.
    await waitFor(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));
    // Hold for a tick longer to catch a stray second call the guard should prevent.
    await new Promise((r) => setTimeout(r, 50));
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    expect(paramsOf(mockAxiosGet.mock.calls[0])).toMatchObject({ page: 1, status: 'active' });
  });

  it('changing only the page issues exactly one fetch with the new page', async () => {
    render(<MemoryRouter><RestaurantsPage /></MemoryRouter>);

    await waitFor(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));
    mockAxiosGet.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    expect(paramsOf(mockAxiosGet.mock.calls[0])).toMatchObject({ page: 2 });
    // No filter should have leaked into the params for a page-only change.
    expect(paramsOf(mockAxiosGet.mock.calls[0])).not.toHaveProperty('status');
  });
});
