/**
 * A customer order placed while a screen was offline must still ring once the
 * screen reconnects (La Tinns, Dec 2026). `notification:new` only reaches screens
 * connected at that moment, so before this the order list caught up and the
 * siren never did.
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../useSocket.js', () => ({ useSocket: vi.fn() }));
vi.mock('../../api/notifications.js', () => ({
  fetchNotifications: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(),
  fetchSettings: vi.fn(), saveSettings: vi.fn(),
}));
vi.mock('../../services/notificationSounds.js', () => ({
  playTone: vi.fn(), isMuted: vi.fn(() => false), setMuted: vi.fn(),
}));
vi.mock('../../services/ringAlert.js', () => ({ startRing: vi.fn(), stopRing: vi.fn() }));

import { useSocket } from '../useSocket.js';
import * as notifApi from '../../api/notifications.js';
import { startRing } from '../../services/ringAlert.js';
import { useNotificationStore } from '../../store/notificationStore.js';
import { useNotifications, CATCH_UP_MS } from '../useNotifications.js';

function makeFakeSocket() {
  const handlers = {};
  return {
    connected: false,
    on(e, fn) { (handlers[e] ||= []).push(fn); },
    off(e, fn) { handlers[e] = (handlers[e] || []).filter((h) => h !== fn); },
    _emit(e, d) { (handlers[e] || []).forEach((fn) => fn(d)); },
  };
}

// La Tinns' real setting: customer orders ring until answered.
const SETTINGS = {
  muteAll: false,
  types: { pwa_order: { enabled: true, sound: true, volume: 1, tone: 'siren', reAlertMinutes: null, ring: true } },
};
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const order = (id, createdAt, status = 'unread') => ({
  _id: id, type: 'pwa_order', status, refId: `ord-${id}`, createdAt, meta: {},
});

describe('useNotifications — catching up after a reconnect', () => {
  let socket;

  beforeEach(() => {
    useNotificationStore.setState({ items: [], settings: null, unreadCount: 0 });
    socket = makeFakeSocket();
    useSocket.mockReturnValue(socket);
    notifApi.fetchNotifications.mockResolvedValue([]);
    notifApi.fetchSettings.mockResolvedValue(SETTINGS);
  });
  afterEach(() => vi.clearAllMocks());

  async function mountAndConnect() {
    const hook = renderHook(() => useNotifications('r1'));
    await waitFor(() => expect(hook.result.current.settings).not.toBeNull());
    act(() => { socket.connected = true; socket._emit('connect'); }); // the first connect
    await act(async () => {});
    return hook;
  }

  it('rings for a customer order that arrived while the screen was offline', async () => {
    const { result } = await mountAndConnect();
    startRing.mockClear();

    notifApi.fetchNotifications.mockResolvedValue([order('missed', ago(60_000))]);
    act(() => { socket._emit('connect'); }); // back after a Wi-Fi drop

    await waitFor(() => expect(startRing).toHaveBeenCalledWith(expect.objectContaining({ id: 'missed', ref: 'ord-missed' })));
    expect(result.current.items.map((i) => i._id)).toContain('missed');
  });

  it('does nothing on the first connect — the screen just loaded its list', async () => {
    notifApi.fetchNotifications.mockResolvedValue([order('old-unread', ago(30_000))]);
    await mountAndConnect();
    expect(startRing).not.toHaveBeenCalled();
  });

  it(`does not ring for an alert older than ${CATCH_UP_MS / 60000} minutes, or one already answered`, async () => {
    await mountAndConnect();
    notifApi.fetchNotifications.mockResolvedValue([
      order('stale', ago(CATCH_UP_MS + 60_000)),
      order('answered', ago(30_000), 'read'),
    ]);
    act(() => { socket._emit('connect'); });
    await act(async () => {});
    await act(async () => {});
    expect(startRing).not.toHaveBeenCalled();
  });

  it('never rings twice for an alert this screen already had', async () => {
    await mountAndConnect();
    act(() => { socket._emit('notification:new', order('live', ago(1000))); });
    expect(startRing).toHaveBeenCalledTimes(1);

    notifApi.fetchNotifications.mockResolvedValue([order('live', ago(1000))]);
    act(() => { socket._emit('connect'); });
    await act(async () => {});
    await act(async () => {});
    expect(startRing).toHaveBeenCalledTimes(1);
  });

  it('with several missed orders, the newest is the one left ringing', async () => {
    await mountAndConnect();
    notifApi.fetchNotifications.mockResolvedValue([order('newer', ago(10_000)), order('older', ago(90_000))]);
    act(() => { socket._emit('connect'); });
    await waitFor(() => expect(startRing).toHaveBeenCalledTimes(2));
    expect(startRing.mock.calls.map((c) => c[0].id)).toEqual(['older', 'newer']);
  });
});
