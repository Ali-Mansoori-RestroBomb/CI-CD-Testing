// #264 bug 3: a captain must be able to add to a table that already has an order, by voice.
import { render, screen, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1',
    plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } },
    flags: { posVoiceSpine: true },
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in' },
    paymentConfig: { upiId: null },
  }),
}));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [
        { tableId: 't1', tableNumber: 1, status: 'free' },
        { tableId: 't4', tableNumber: 4, status: 'occupied' },
      ],
      menu: [], favorites: [], offers: [], loading: false,
      refresh: vi.fn(), refreshTables: vi.fn(),
    }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));
vi.mock('../../../../hooks/useSocket.js', () => ({ useSocket: () => ({ on: vi.fn(), off: vi.fn() }) }));

const { voice, spoken } = vi.hoisted(() => ({ voice: {}, spoken: [] }));
vi.mock('../../voice/useSlingPosVoice.js', () => ({
  default: ({ onAction, enabled }) => {
    if (enabled) voice.onAction = onAction;
    return { voiceOn: true, muted: false, awake: true, lastHeard: '', toggleMute: vi.fn(), start: vi.fn(), stop: vi.fn() };
  },
}));
vi.mock('../../../../services/slingSpeaker.js', async (orig) => ({
  ...(await orig()),
  speakText: (rid, text) => { spoken.push(text); },
}));
vi.mock('../OrderScreen.jsx', () => ({
  default: ({ target, voiceInitialAction }) => (
    <div data-testid="order-screen" data-then={JSON.stringify(voiceInitialAction)}>{target?.label}</div>
  ),
}));

import SpotMapPage from '../SpotMapPage.jsx';

async function say(action, transcript = '') {
  await waitFor(() => expect(voice.onAction).toBeTypeOf('function'));
  act(() => { voice.onAction({ action, transcript }); });
}

describe('voice on a table that already has an order', () => {
  beforeEach(() => { spoken.length = 0; voice.onAction = null; });

  it('"table 4" opens the order screen, not the bill', async () => {
    render(<SpotMapPage />);
    await say({ action: 'open_table', table: 4 });
    expect(await screen.findByTestId('order-screen')).toHaveTextContent('Spot 4');
    expect(spoken.join(' ')).toMatch(/Table 4 ka order chal raha hai/);
  });

  it('"table 4 pe do cappuccino" carries the dishes into that order screen', async () => {
    render(<SpotMapPage />);
    const then = { action: 'add_line', itemId: 'm1', qty: 2 };
    await say({ action: 'open_table', table: 4, then });
    const scr = await screen.findByTestId('order-screen');
    expect(JSON.parse(scr.dataset.then)).toEqual(then);
  });

  it('a free table is unchanged', async () => {
    render(<SpotMapPage />);
    await say({ action: 'open_table', table: 1 });
    expect(await screen.findByTestId('order-screen')).toHaveTextContent('Spot 1');
    expect(spoken.join(' ')).toMatch(/Table 1 khol diya/);
  });
});
