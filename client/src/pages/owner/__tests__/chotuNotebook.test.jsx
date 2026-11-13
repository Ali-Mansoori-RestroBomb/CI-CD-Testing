// B7.1 (#214): the notebook renders from /today and /notes.
import { render, screen, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { api } = vi.hoisted(() => ({
  api: {
    fetchToday: vi.fn(), fetchNotes: vi.fn(), fetchDays: vi.fn(),
    markNoteRead: vi.fn(), markNoteDone: vi.fn(), snoozeNote: vi.fn(),
  },
}));
vi.mock('../../../api/chotu.js', () => api);
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ _id: 'r1' }) }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role: 'owner' } }) }));
// The Ask bar opens its own SSE stream; the notebook only has to give it a home.
vi.mock('../../../components/brain/BrainAskInline.jsx', () => ({ default: () => <div data-testid="ask-bar" /> }));

import ChotuNotebook from '../ChotuNotebook.jsx';

const note = (id, over = {}) => ({
  id, kind: 'alert', topic: 'sales', severity: 'attention', title: `T${id}`, body: `B${id}`,
  status: 'unread', createdAt: new Date().toISOString(), deepLink: null, ...over,
});

const draw = () => render(<MemoryRouter><ChotuNotebook /></MemoryRouter>);

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.fetchToday.mockResolvedValue({
    businessDay: '2026-11-13', tier: 'full', unreadCount: 2,
    day: { score: 4, reasons: [{ key: 'dinner', text: 'dinner slow tha' }], myReply: { value: 2 } },
    attention: [note('a1'), note('a2')],
    notes: [note('n1')],
    goals: [{ id: 'g1', title: 'Is hafte 2 lakh', type: 'revenue', progress: { percent: 60 } }],
  });
  api.fetchNotes.mockResolvedValue({ notes: [note('s1'), note('s2')], nextBefore: null });
  api.fetchDays.mockResolvedValue({ days: [{ businessDay: '2026-11-12', score: 3, myReply: 4 }] });
});

describe('Chotu ki notebook', () => {
  it('opens on what Chotu noticed: the score, its reasons, and both numbers', async () => {
    draw();
    expect(await screen.findByText('dinner slow tha')).toBeInTheDocument();
    expect(screen.getByLabelText('4 out of 5')).toBeInTheDocument();
    expect(screen.getByLabelText('2 out of 5')).toBeInTheDocument();
  });

  it('shows at most three things to attend to, however many arrive', async () => {
    api.fetchToday.mockResolvedValue({
      businessDay: '2026-11-13', unreadCount: 0, day: null, goals: [], notes: [],
      attention: ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => note(id)),
    });
    draw();
    const section = await screen.findByLabelText('Abhi dhyaan do', { selector: 'section' }).catch(() => null);
    const region = section || screen.getByRole('heading', { name: /abhi dhyaan do/i }).closest('section');
    await waitFor(() => expect(within(region).getAllByRole('article').length).toBe(3));
  });

  it('renders the stream from /notes, separate from today', async () => {
    draw();
    expect(await screen.findByText('Bs1')).toBeInTheDocument();
    expect(screen.getByText('Bs2')).toBeInTheDocument();
  });

  it('a filter chip starts a fresh stream rather than paging into the old one', async () => {
    draw();
    await screen.findByText('Bs1');
    api.fetchNotes.mockClear();
    await act(async () => { screen.getByRole('button', { name: 'Naya' }).click(); });
    await waitFor(() => expect(api.fetchNotes).toHaveBeenCalled());
    const [, opts] = api.fetchNotes.mock.calls.at(-1);
    expect(opts.status).toBe('unread');
    expect(opts.before).toBeUndefined();
  });

  it('draws the mood calendar from its own window', async () => {
    draw();
    await waitFor(() => expect(api.fetchDays).toHaveBeenCalledWith('r1'));
    expect(await screen.findByLabelText(/2026-11-12/)).toBeInTheDocument();
  });

  it('gives the Ask bar a home', async () => {
    draw();
    expect(await screen.findByTestId('ask-bar')).toBeInTheDocument();
  });

  it('a manager sees no goals — /today blanks them server-side, and the page agrees', async () => {
    api.fetchToday.mockResolvedValue({
      businessDay: '2026-11-13', unreadCount: 0, day: null, attention: [], notes: [], goals: [],
    });
    draw();
    await waitFor(() => expect(api.fetchToday).toHaveBeenCalled());
    expect(screen.queryByRole('heading', { name: 'Goals' })).not.toBeInTheDocument();
  });
});
