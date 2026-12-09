// client/src/pages/owner/spotmap/__tests__/fullScreenPos.test.jsx
// TDD: Task 1 — chrome-free /pos route + FullScreenPos + entry/exit
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// SpotMapPage now uses useSearchParams. The FullScreenPos tests wrap with
// MemoryRouter so they get a real router context; the bare <SpotMapPage />
// tests at the bottom do not, so we stub useSearchParams here. Spreading the
// real module keeps MemoryRouter / Routes / Route fully functional.
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

// ── Mutable auth user ──────────────────────────────────────────────────────
let mockUser = { restaurantId: 'r1', role: 'owner' };
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));

// ── Axios mock — default returns a dine_in restaurant ─────────────────────
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() =>
      Promise.resolve({
        data: {
          _id: 'r1',
          name: 'Test Cafe',
          settings: {
            fastOrderMode: 'dine_in',
            categoryColors: {},
            discounts: [],
            charges: [],
            fastPos: {},
          },
          paymentConfig: { upiId: null },
          flags: {},
        },
      })
    ),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

// ── SpotMapPage local dependencies ────────────────────────────────────────
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [],
      favorites: [],
      offers: [],
      loading: false,
      refresh: vi.fn(),
    }),
  };
});

vi.mock('../useParkedCarts.js', () => ({
  useParkedCarts: () => ({
    parked: [],
    park: vi.fn(),
    resume: vi.fn(),
    remove: vi.fn(),
  }),
}));

// Stub PendingApprovalBar so it doesn't fire extra axios calls
vi.mock('../PendingApprovalBar.jsx', () => ({ default: () => null }));

import axios from '../../../../api/axiosInstance.js';
import FullScreenPos from '../FullScreenPos.jsx';
import SpotMapPage from '../SpotMapPage.jsx';

const dineInRestaurant = {
  _id: 'r1',
  name: 'Test Cafe',
  settings: {
    fastOrderMode: 'dine_in',
    categoryColors: {},
    discounts: [],
    charges: [],
    fastPos: {},
  },
  paymentConfig: { upiId: null },
  flags: {},
};

const superFlashRestaurant = {
  ...dineInRestaurant,
  settings: {
    ...dineInRestaurant.settings,
    fastOrderMode: 'takeaway',
    fastPos: { punchScreen: 'super' },
  },
};

// ── FullScreenPos tests ────────────────────────────────────────────────────
describe('FullScreenPos', () => {
  beforeEach(() => {
    mockUser = { restaurantId: 'r1', role: 'owner' };
    axios.get.mockImplementation(() =>
      Promise.resolve({ data: dineInRestaurant })
    );
  });

  it('redirects to /login when there is no authenticated user', () => {
    mockUser = null;
    render(
      <MemoryRouter initialEntries={['/pos']}>
        <Routes>
          <Route path="/pos" element={<FullScreenPos />} />
          <Route path="/login" element={<div data-testid="login-page" />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByTestId('login-page')).toBeInTheDocument();
  });

  it('redirects to /login when the user has no restaurantId', () => {
    mockUser = { role: 'owner' }; // no restaurantId
    render(
      <MemoryRouter initialEntries={['/pos']}>
        <Routes>
          <Route path="/pos" element={<FullScreenPos />} />
          <Route path="/login" element={<div data-testid="login-page" />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByTestId('login-page')).toBeInTheDocument();
  });

  it('renders SpotMapPage content and Exit button with no sidebar when authenticated', async () => {
    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );

    // Exit button from FullScreenPos corner bar visible after restaurant loads
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /back to fast pos/i })
      ).toBeInTheDocument()
    );

    // SpotMapPage marker: SpotGrid always renders "Add spot" button
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /add spot/i })
      ).toBeInTheDocument()
    );

    // No OwnerLayout sidebar/navigation chrome in the tree
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  // Super Flash POS IS its own landing screen — no separate grid step to reach
  // it from, unlike OrderScreen — so treating it as "a flow is open" the same
  // way OrderScreen is meant the /pos tab switcher could never show there at
  // all while merely browsing/building a cart (before Pay is even tapped).
  it('shows the /pos tab switcher while browsing Super Flash POS (before Pay)', async () => {
    axios.get.mockImplementation(() => Promise.resolve({ data: superFlashRestaurant }));
    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /back to fast pos/i })).toBeInTheDocument()
    );
    expect(screen.getByRole('navigation', { name: /pos views/i })).toBeInTheDocument();
  });

  it('shows the signed-in captain\'s initials in the corner, full name in the accessible label and tooltip', async () => {
    mockUser = { restaurantId: 'r1', role: 'captain', name: 'Ravi Captain', email: 'ravi@x.com' };
    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByLabelText(/signed in as/i)).toBeInTheDocument());
    const badge = screen.getByLabelText(/signed in as/i);
    expect(badge).toHaveTextContent('RC');
    expect(badge).toHaveAttribute('aria-label', 'Signed in as Ravi Captain');
    expect(badge).toHaveAttribute('title', 'Ravi Captain');
  });

  it('falls back to email, then role, when the account has no name set', async () => {
    mockUser = { restaurantId: 'r1', role: 'cashier', email: 'noname@x.com' };
    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByLabelText(/signed in as/i)).toHaveAttribute('title', 'noname@x.com'));

    mockUser = { restaurantId: 'r1', role: 'cashier' };
    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getAllByLabelText(/signed in as/i).at(-1)).toHaveAttribute('title', 'cashier'));
  });

  it('restaurant from /restaurants/me flows through RestaurantProvider to SpotMapPage via context', async () => {
    // A takeaway restaurant forces SpotMapPage to render "New order" instead of the
    // spot grid — this only happens if SpotMapPage actually reads fastOrderMode from
    // useRestaurant(), proving the context flows from FullScreenPos's provider.
    axios.get.mockResolvedValueOnce({
      data: {
        ...dineInRestaurant,
        settings: { ...dineInRestaurant.settings, fastOrderMode: 'takeaway' },
      },
    });

    render(
      <MemoryRouter>
        <FullScreenPos />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /new order/i })
      ).toBeInTheDocument()
    );
  });
});

// ── SpotMapPage fullscreen prop tests ──────────────────────────────────────
describe('SpotMapPage fullscreen prop', () => {
  beforeEach(() => {
    mockUser = { restaurantId: 'r1', role: 'owner' };
  });

  it('shows "Full screen" entry button when fullscreen prop is false (default)', () => {
    render(<SpotMapPage />);
    expect(
      screen.getByRole('button', { name: /full screen/i })
    ).toBeInTheDocument();
  });

  it('hides "Full screen" entry button when fullscreen prop is true', () => {
    render(<SpotMapPage fullscreen />);
    expect(
      screen.queryByRole('button', { name: /full screen/i })
    ).toBeNull();
  });
});
