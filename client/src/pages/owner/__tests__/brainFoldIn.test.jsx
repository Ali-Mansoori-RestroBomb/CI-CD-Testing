/**
 * #214 — the Brain page folded into the notebook.
 *
 * The claim: nothing died. The twelve panels live under "Gehrai mein", /brain
 * resolves into that level for a store with Chotu on, and a store without
 * Chotu — which is every store today — sees the page exactly as it was.
 */
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { api, chotuApi, restaurant } = vi.hoisted(() => ({
  api: { default: { get: vi.fn() } },
  chotuApi: {
    fetchToday: vi.fn(), fetchNotes: vi.fn(), fetchDays: vi.fn(),
    markNoteRead: vi.fn(), markNoteDone: vi.fn(), snoozeNote: vi.fn(),
  },
  restaurant: { current: { _id: 'r1', flags: { chotuNotes: true } } },
}));
vi.mock('../../../api/axiosInstance.js', () => api);
vi.mock('../../../api/chotu.js', () => chotuApi);
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => restaurant.current }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'owner', restaurantId: 'r1' } }),
}));
vi.mock('../../../components/brain/BrainAskInline.jsx', () => ({ default: () => <div data-testid="ask-bar" /> }));
// The panels fetch; the fold-in is about which ones are REACHABLE, not what they draw.
vi.mock('../../../components/brain/BrainSectionPanel.jsx', () => ({
  default: ({ children }) => <div data-testid="panel">{typeof children === 'function' ? null : children}</div>,
}));

import ChotuNotebook from '../ChotuNotebook.jsx';
import BrainRouteGate from '../BrainRouteGate.jsx';

const TODAY = {
  businessDay: '2026-11-13', tier: 'full', unreadCount: 0,
  day: { score: 4, reasons: [], myReply: null }, attention: [], notes: [], goals: [],
};

beforeEach(() => {
  api.default.get.mockReset().mockImplementation((url) => {
    if (url === '/restaurants/me') return Promise.resolve({ data: { _id: 'r1', flags: { chotuNotes: true }, plan: { tier: 'growth', isActive: true, featureOverrides: {} } } });
    if (String(url).endsWith('/chotu/tier')) return Promise.resolve({ data: { tier: 'full' } });
    return Promise.resolve({ data: {} });
  });
  for (const fn of Object.values(chotuApi)) fn.mockReset();
  chotuApi.fetchToday.mockResolvedValue(TODAY);
  chotuApi.fetchNotes.mockResolvedValue({ notes: [], nextBefore: null });
  chotuApi.fetchDays.mockResolvedValue({ days: [] });
  restaurant.current = { _id: 'r1', flags: { chotuNotes: true } };
});

function HistoryProbe() {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <div>
      <output data-testid="current-url">
        {location.pathname + location.search}
      </output>
      <button onClick={() => navigate(-1)}>Test Back</button>
      <button onClick={() => navigate(1)}>Test Forward</button>
    </div>
  );
}

const draw = (path = '/chotu') => render(
  <MemoryRouter initialEntries={[path]}>
    <HistoryProbe />
    <Routes>
      <Route path="/chotu" element={<ChotuNotebook />} />
      <Route path="/brain" element={<BrainRouteGate />} />
    </Routes>
  </MemoryRouter>,
);

describe('the notebook holds two levels', () => {
  it('opens on Aaj, not on a tab bar of twelve', async () => {
    draw();
    expect(await screen.findByRole('heading', { name: 'Aaj ka din' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Aaj' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Gehrai mein' })).toHaveAttribute('aria-selected', 'false');
  });

  it('Gehrai mein reveals the old Brain panels', async () => {
    draw();
    await screen.findByRole('heading', { name: 'Aaj ka din' });
    await act(async () => { screen.getByRole('tab', { name: 'Gehrai mein' }).click(); });
    // The Brain tab bar, with its panels, and no second "Brain" page title.
    await waitFor(() => expect(screen.getByText('Daily Pulse')).toBeInTheDocument());
    for (const label of ['Menu Doctor', 'Churn', 'Forecast', 'Complaints', 'Staff', 'Pricing']) {
      expect(screen.getByText(label), label).toBeInTheDocument();
    }
    expect(screen.queryByRole('heading', { name: 'Brain' })).not.toBeInTheDocument();
  });

  it('the notebook sections are not rendered underneath the deep view', async () => {
    draw('/chotu?view=more');
    await waitFor(() => expect(screen.getByText('Daily Pulse')).toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: 'Aaj ka din' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Kya hua' })).not.toBeInTheDocument();
  });

  it('the Ask bar stays on both levels — asking is the one thing you always do', async () => {
    draw('/chotu?view=more');
    expect(await screen.findByTestId('ask-bar')).toBeInTheDocument();
  });

  it('?view=more lands straight in the deep level, so a link can point at it', async () => {
    draw('/chotu?view=more');
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Gehrai mein' })).toHaveAttribute('aria-selected', 'true'));
  });

  it('?tab= opens the panel it names', async () => {
    draw('/chotu?view=more&tab=churn');
    await waitFor(() => expect(screen.getByText('Churn')).toBeInTheDocument());
  });

  it('supports browser Back and Forward between notebook levels', async () => {
  draw();

  await screen.findByRole('heading', { name: 'Aaj ka din' });

  await act(async () => {
    screen.getByRole('tab', { name: 'Gehrai mein' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent)
      .toBe('/chotu?view=more');
  });

  await act(async () => {
    screen.getByRole('button', { name: 'Test Back' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent).toBe('/chotu');
    expect(screen.getByRole('tab', { name: 'Aaj' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  await act(async () => {
    screen.getByRole('button', { name: 'Test Forward' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent)
      .toBe('/chotu?view=more');
    expect(screen.getByRole('tab', { name: 'Gehrai mein' }))
      .toHaveAttribute('aria-selected', 'true');
  });
});

it('supports browser Back and Forward between Brain panels', async () => {
  draw('/chotu?view=more&tab=pulse');

  await screen.findByText('Daily Pulse');

  await act(async () => {
    screen.getByRole('button', { name: 'Pricing' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent)
      .toBe('/chotu?view=more&tab=pricing');
  });

  await act(async () => {
    screen.getByRole('button', { name: 'Test Back' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent)
      .toBe('/chotu?view=more&tab=pulse');
  });

  await act(async () => {
    screen.getByRole('button', { name: 'Test Forward' }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('current-url').textContent)
      .toBe('/chotu?view=more&tab=pricing');
  });
});
});

describe('/brain compatibility redirect', () => {
  it('redirects to the Gehrai mein level', async () => {
    draw('/brain');

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Gehrai mein' }))
        .toHaveAttribute('aria-selected', 'true')
    );
  });

  it('preserves the pricing deep link', async () => {
    draw('/brain?tab=pricing');

    await waitFor(() =>
      expect(screen.getByText('Pricing')).toBeInTheDocument()
    );
  });

  it('preserves the pulse deep link', async () => {
    draw('/brain?tab=pulse');

    await waitFor(() =>
      expect(screen.getByText('Daily Pulse')).toBeInTheDocument()
    );
  });

  it('redirects even when Chotu is disabled', async () => {
    restaurant.current = { _id: 'r1', flags: { chotuNotes: false } };
    draw('/brain');

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Gehrai mein' }))
        .toHaveAttribute('aria-selected', 'true')
    );

    expect(screen.queryByRole('heading', { name: 'Brain' }))
      .not.toBeInTheDocument();
  });

  it('redirects to the notebook while restaurant information is loading', async () => {
  restaurant.current = null;
  draw('/brain');

  expect(await screen.findByText('Khol raha hoon…')).toBeInTheDocument();

  expect(screen.queryByRole('heading', { name: 'Brain' }))
    .not.toBeInTheDocument();
});
});

describe('goals are reachable from the notebook', () => {
  it('with no goals at all there is still a way to make one', async () => {
    draw();
    const link = await screen.findByRole('link', { name: 'Goal banao' });
    expect(link).toHaveAttribute('href', '/chotu?view=more&tab=goals');
    expect(screen.getByText(/Abhi koi goal nahi/)).toBeInTheDocument();
  });

  it('with goals, the link edits them instead', async () => {
    chotuApi.fetchToday.mockResolvedValue({
      ...TODAY, goals: [{ id: 'g1', title: 'Is hafte 2 lakh', type: 'revenue', progress: { percent: 60 } }],
    });
    draw();
    expect(await screen.findByRole('link', { name: 'Badlo' })).toBeInTheDocument();
  });

  it('a light-tier store sees no goals section — goals need full Chotu', async () => {
    chotuApi.fetchToday.mockResolvedValue({ ...TODAY, tier: 'light', goals: [] });
    draw();
    await screen.findByRole('heading', { name: 'Aaj ka din' });
    expect(screen.queryByRole('heading', { name: 'Goals' })).not.toBeInTheDocument();
  });
});
