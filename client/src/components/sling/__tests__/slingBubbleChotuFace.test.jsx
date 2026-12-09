/**
 * C7, one face: SlingBubble's emoji orb becomes <Chotu> wherever the Chotu tier
 * is not 'off', and that is flags.chotuNotes alone (services/chotu/tier.js). A
 * light-tier store still gets the face: chotuFull only separates light from full.
 *
 * The flag-off path matters as much as the flag-on one. It is what every other
 * store sees, so a gate that silently opens is the same bug as one that never does.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
// The bubble reads the current route now (B6.2, #213): the once-per-screen peek
// and the POS/KDS silence are both decided by the pathname.
import { MemoryRouter } from 'react-router-dom';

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

import SlingBubble from '../SlingBubble.jsx';

const BOMB = '\u{1F4A3}';
const FACE = 'svg[role="img"]';

const store = ({ flag, tier = 'growth' }) => ({
  _id: 'r1',
  flags: { chotuNotes: flag },
  plan: { tier, isActive: true },
});

const draw = async (route = '/dashboard') => {
  let container;
  await act(async () => {
    ({ container } = render(
      <MemoryRouter initialEntries={[route]}><SlingBubble restaurantId="r1" /></MemoryRouter>,
    ));
  });
  return container;
};

beforeEach(() => { mockRestaurant = null; mockCoach = null; });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('SlingBubble wears the Chotu face only where Chotu is on', () => {
  it('keeps the old orb before the restaurant has loaded', async () => {
    const c = await draw();
    expect(c.textContent).toContain(BOMB);
    expect(c.querySelector(FACE)).toBeNull();
  });

  it('keeps the old orb with the flag off, on any plan', async () => {
    mockRestaurant = store({ flag: false });
    const c = await draw();
    expect(c.textContent).toContain(BOMB);
    expect(c.querySelector(FACE)).toBeNull();
  });

  it('keeps the old orb when the flag was never set', async () => {
    mockRestaurant = { _id: 'r1', plan: { tier: 'growth', isActive: true } };
    const c = await draw();
    expect(c.textContent).toContain(BOMB);
    expect(c.querySelector(FACE)).toBeNull();
  });

  it('wears the face with the flag on, and drops the emoji', async () => {
    mockRestaurant = store({ flag: true });
    const c = await draw();
    expect(c.querySelector(FACE)).not.toBeNull();
    expect(c.textContent).not.toContain(BOMB);
  });

  it('wears the face on a light-tier store too: the plan does not decide this', async () => {
    mockRestaurant = store({ flag: true, tier: 'starter' });
    const c = await draw();
    expect(c.querySelector(FACE)).not.toBeNull();
    expect(c.textContent).not.toContain(BOMB);
  });

  it('rests on idle when there is nothing to say', async () => {
    mockRestaurant = store({ flag: true });
    const c = await draw();
    expect(c.querySelector(FACE).getAttribute('aria-label')).toBe('Chotu shaant baitha hai');
  });
});
