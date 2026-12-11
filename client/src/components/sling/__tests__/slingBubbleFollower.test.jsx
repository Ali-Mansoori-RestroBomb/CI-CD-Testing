/**
 * B6.2 (#213) — the follower, in the bubble it actually lives in.
 *
 * The hook's rules have their own tests. These are the two the ticket names as
 * its done-when: it never peeks while a POS order is open, and where you drag
 * it is where it stays.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { POS_KEY } from '../../chotu/useChotuFollower.js';

let mockRestaurant = null;
let mockCoach = null;

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
  useRefetchRestaurant: () => vi.fn(),
}));
vi.mock('../../../api/brain.js', () => ({
  fetchFloorSignals: vi.fn(async () => ({ signals: [] })),
  fetchUpsellRoi: vi.fn(async () => null),
  speakLine: vi.fn(async () => ({})),
}));
vi.mock('../../../services/slingSpeaker.js', () => ({ playB64: vi.fn() }));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../store/slingCoachStore.js', () => ({
  useSlingCoachStore: (selector) => selector({ coach: mockCoach, addHandler: null, sizeUpHandler: null }),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'owner', restaurantId: 'r1' } }),
}));
vi.mock('../globalVoiceDecision.js', () => ({
  readyNoticeForViewer: () => null, READY_NOTICE_EVENT: 'rb:ready-notice',
}));
vi.mock('../../brain/BrainAskInline.jsx', () => ({
  default: ({ screen }) => <div data-testid="mini-chat" data-screen={screen} />,
}));

import SlingBubble from '../SlingBubble.jsx';

const chotuStore = { _id: 'r1', flags: { chotuNotes: true }, plan: { tier: 'growth', isActive: true } };

const draw = async (route = '/dashboard') => {
  let container;
  await act(async () => {
    ({ container } = render(
      <MemoryRouter initialEntries={[route]}><SlingBubble restaurantId="r1" /></MemoryRouter>,
    ));
  });
  return container;
};

/** The collapsed pill carries a peek only when it has widened past the orb. */
const isPeeking = (container) => {
  const pill = container.firstElementChild;
  return pill ? pill.style.maxWidth === '340px' : false;
};

beforeEach(() => {
  mockRestaurant = chotuStore;
  mockCoach = null;
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the follower never peeks where it must not', () => {
  it('peeks on an ordinary screen', async () => {
    const c = await draw('/dashboard');
    expect(isPeeking(c)).toBe(true);
  });

  it('NEVER peeks on a POS screen', async () => {
    for (const route of ['/qsr-pos', '/take-order', '/pos', '/spot-map']) {
      const c = await draw(route);
      expect(isPeeking(c), route).toBe(false);
      cleanup();
    }
  });

  it('NEVER peeks on the KDS', async () => {
    const c = await draw('/kitchen');
    expect(isPeeking(c)).toBe(false);
  });

  it('NEVER peeks while a cart is open, even on an ordinary screen', async () => {
    // The ticket's own line: a character that moves while someone is taking an
    // order at a table is the fastest way to get the feature switched off.
    mockCoach = { seedName: 'Paneer Tikka', suggestions: [{ menuItemId: 'm1', name: 'Lassi', price: 90 }] };
    const c = await draw('/dashboard');
    expect(isPeeking(c)).toBe(false);
  });

  it('the orb itself is still there on POS — it is the orb that stays, not nothing', async () => {
    const c = await draw('/qsr-pos');
    expect(c.querySelector('svg')).toBeTruthy();
  });

  it('a store without Chotu is untouched by any of this', async () => {
    mockRestaurant = { _id: 'r1', flags: { chotuNotes: false }, plan: { tier: 'growth', isActive: true } };
    const c = await draw('/qsr-pos');
    // No face, no follower rules — the bubble it has always had.
    expect(c.textContent).toContain('💣');
  });
});

describe('where you drag it is where it stays', () => {
  it('a remembered position is restored on the next mount', async () => {
    localStorage.setItem(POS_KEY, JSON.stringify({ left: 140, top: 260 }));
    const c = await draw('/dashboard');
    const pill = c.firstElementChild;
    expect(pill.style.left).toBe('140px');
    expect(pill.style.top).toBe('260px');
  });

  it('with nothing remembered it sits in its default corner', async () => {
    const c = await draw('/dashboard');
    const pill = c.firstElementChild;
    expect(pill.style.right).toBe('20px');
    expect(pill.style.left).toBe('');
  });

  it('a position off this window is ignored rather than stranding it', async () => {
    localStorage.setItem(POS_KEY, JSON.stringify({ left: 99999, top: 10 }));
    const c = await draw('/dashboard');
    expect(c.firstElementChild.style.right).toBe('20px');
  });

  it('a store without Chotu does not read or restore a position', async () => {
    mockRestaurant = { _id: 'r1', flags: { chotuNotes: false }, plan: { tier: 'growth', isActive: true } };
    localStorage.setItem(POS_KEY, JSON.stringify({ left: 140, top: 260 }));
    const c = await draw('/dashboard');
    expect(c.firstElementChild.style.left).toBe('');
  });
});

describe('the mini chat', () => {
  it('opens from the console and carries the screen it was asked from', async () => {
    const c = await draw('/reports/sales');
    await act(async () => { c.firstElementChild.click(); });          // open the console
    await act(async () => { screen.getByRole('button', { name: 'Chotu se poocho' }).click(); });
    const chat = screen.getByTestId('mini-chat');
    expect(chat).toBeInTheDocument();
    expect(chat).toHaveAttribute('data-screen', '/reports/sales');
  });

  it('is not offered at all to a store without Chotu', async () => {
    mockRestaurant = { _id: 'r1', flags: { chotuNotes: false }, plan: { tier: 'growth', isActive: true } };
    const c = await draw('/dashboard');
    await act(async () => { c.firstElementChild.click(); });
    expect(screen.queryByRole('button', { name: 'Chotu se poocho' })).not.toBeInTheDocument();
  });
});
