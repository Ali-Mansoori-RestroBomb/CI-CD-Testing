/**
 * Tests for useNotifications hook.
 *
 * Mocks: useSocket (fake emitter), api/notifications, services/notificationSounds.
 * Uses the real notificationStore (Zustand) — reset via setState in beforeEach.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks — must be declared before any imports that use them.
// ---------------------------------------------------------------------------

vi.mock('../useSocket.js', () => ({
  useSocket: vi.fn(),
}));

vi.mock('../../api/notifications.js', () => ({
  fetchNotifications: vi.fn(),
  markRead:           vi.fn(),
  markAllRead:        vi.fn(),
  fetchSettings:      vi.fn(),
  saveSettings:       vi.fn(),
}));

vi.mock('../../services/notificationSounds.js', () => ({
  playTone:  vi.fn(),
  isMuted:   vi.fn(() => false),
  setMuted:  vi.fn(),
}));

// ---------------------------------------------------------------------------
// Imports (after mocks are hoisted)
// ---------------------------------------------------------------------------

import { useSocket }         from '../useSocket.js';
import * as notifApi         from '../../api/notifications.js';
import * as sounds           from '../../services/notificationSounds.js';
import { useNotificationStore } from '../../store/notificationStore.js';
import { useNotifications }  from '../useNotifications.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Creates a minimal fake Socket.IO-like emitter. */
function makeFakeSocket() {
  const handlers = {};
  return {
    on(event, fn) {
      handlers[event] = handlers[event] ?? [];
      handlers[event].push(fn);
    },
    off(event, fn) {
      if (handlers[event]) {
        handlers[event] = handlers[event].filter((h) => h !== fn);
      }
    },
    /** Test helper — fire an event into all registered listeners. */
    _emit(event, data) {
      (handlers[event] ?? []).forEach((fn) => fn(data));
    },
  };
}

/** Flush resolved promises so useEffect async callbacks settle. */
async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BILL_ASKED_SETTINGS = {
  muteAll: false,
  types: {
    bill_asked: {
      enabled:        true,
      sound:          true,
      tone:           'rising',
      volume:         0.7,
      reAlertMinutes: 2,
    },
  },
};

const DISABLED_SETTINGS = {
  muteAll: false,
  types: {
    bill_asked: {
      enabled:        false,
      sound:          true,
      tone:           'rising',
      volume:         0.7,
      reAlertMinutes: 2,
    },
  },
};

const SOUND_OFF_SETTINGS = {
  muteAll: false,
  types: {
    bill_asked: {
      enabled:        true,
      sound:          false,
      tone:           'rising',
      volume:         0.7,
      reAlertMinutes: 2,
    },
  },
};

const MUTE_ALL_SETTINGS = {
  muteAll: true,
  types: {
    bill_asked: {
      enabled:        true,
      sound:          true,
      tone:           'rising',
      volume:         0.7,
      reAlertMinutes: 2,
    },
  },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useNotifications', () => {
  let fakeSocket;

  beforeEach(() => {
    // Reset store to empty state.
    useNotificationStore.setState({ items: [], settings: null, unreadCount: 0 });

    fakeSocket = makeFakeSocket();
    useSocket.mockReturnValue(fakeSocket);

    notifApi.fetchNotifications.mockResolvedValue([]);
    notifApi.fetchSettings.mockResolvedValue(BILL_ASKED_SETTINGS);
    notifApi.markRead.mockResolvedValue({});
    notifApi.markAllRead.mockResolvedValue({});

    sounds.playTone.mockClear();
    sounds.isMuted.mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Test 1: mount hydration
  // -------------------------------------------------------------------------
  it('on mount calls fetchNotifications + fetchSettings and hydrates the store', async () => {
    const items = [
      { _id: 'n1', type: 'bill_asked', status: 'unread', refId: 'ord1' },
    ];
    notifApi.fetchNotifications.mockResolvedValue(items);

    const { result } = renderHook(() => useNotifications('r1'));

    await waitFor(() => {
      expect(notifApi.fetchNotifications).toHaveBeenCalledWith('r1');
      expect(notifApi.fetchSettings).toHaveBeenCalledWith('r1');
    });

    await waitFor(() => {
      expect(result.current.items).toHaveLength(1);
      expect(result.current.unreadCount).toBe(1);
      expect(result.current.settings).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Test 2: notification:new with enabled type — addOne + playTone
  // -------------------------------------------------------------------------
  it('notification:new with enabled type adds to store and plays tone', async () => {
    const { result } = renderHook(() => useNotifications('r1'));

    // Wait for settings to load so the socket handler sees the correct config.
    await waitFor(() => {
      expect(result.current.settings).not.toBeNull();
    });

    const doc = { _id: 'n2', type: 'bill_asked', status: 'unread', refId: 'ord2' };

    act(() => {
      fakeSocket._emit('notification:new', doc);
    });

    await waitFor(() => {
      expect(result.current.items).toHaveLength(1);
    });

    expect(sounds.playTone).toHaveBeenCalledWith('rising', { volume: 0.7 });
  });

  // -------------------------------------------------------------------------
  // Test 3: notification:new with enabled:false — NOT added to store
  // -------------------------------------------------------------------------
  it('notification:new with enabled:false does NOT add to store', async () => {
    notifApi.fetchSettings.mockResolvedValue(DISABLED_SETTINGS);

    const { result } = renderHook(() => useNotifications('r1'));

    await waitFor(() => {
      expect(result.current.settings).not.toBeNull();
    });

    const doc = { _id: 'n3', type: 'bill_asked', status: 'unread', refId: 'ord3' };

    act(() => {
      fakeSocket._emit('notification:new', doc);
    });

    // Items stay empty; playTone must not be called.
    expect(result.current.items).toHaveLength(0);
    expect(sounds.playTone).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Test 4: re-alert timer replays tone after reAlertMinutes elapses
  // -------------------------------------------------------------------------
  it('re-plays tone after reAlertMinutes elapses for an unread item', async () => {
    vi.useFakeTimers();

    // Pre-seed settings in the store so the socket handler sees config
    // immediately (avoids racing against the async fetchSettings call under
    // fake timers where Promises still resolve but timers are frozen).
    useNotificationStore.setState({ items: [], settings: BILL_ASKED_SETTINGS, unreadCount: 0 });

    const { result } = renderHook(() => useNotifications('r1'));

    // Flush the async API calls from mount effects.
    await flushAsync();

    // Confirm settings is available (either pre-seeded or loaded via mock).
    expect(result.current.settings).not.toBeNull();

    const doc = { _id: 'n4', type: 'bill_asked', status: 'unread', refId: 'ord4' };

    act(() => {
      fakeSocket._emit('notification:new', doc);
    });

    // First alert plays immediately on notification:new.
    expect(sounds.playTone).toHaveBeenCalledTimes(1);

    // Advance past reAlertMinutes (2 min = 120 000 ms).
    // The interval fires every 30 s, so we advance 2 min + 30 s to guarantee
    // at least one interval tick lands after the threshold.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 30_000 + 1);
    });

    // Re-alert tone should have fired a second time.
    expect(sounds.playTone).toHaveBeenCalledTimes(2);
    expect(sounds.playTone).toHaveBeenLastCalledWith('rising', { volume: 0.7 });
  });

  // -------------------------------------------------------------------------
  // Test 5: re-alert does NOT play when type has sound:false
  // -------------------------------------------------------------------------
  it('does NOT re-play tone when type has sound:false', async () => {
    vi.useFakeTimers();

    useNotificationStore.setState({ items: [], settings: SOUND_OFF_SETTINGS, unreadCount: 0 });
    notifApi.fetchSettings.mockResolvedValue(SOUND_OFF_SETTINGS);

    const { result } = renderHook(() => useNotifications('r1'));
    await flushAsync();
    expect(result.current.settings).not.toBeNull();

    const doc = { _id: 'n5', type: 'bill_asked', status: 'unread', refId: 'ord5' };

    act(() => {
      fakeSocket._emit('notification:new', doc);
    });

    // The on-arrival play is suppressed by sound:false too (existing gate).
    // Tone must not have played at all.
    expect(sounds.playTone).not.toHaveBeenCalled();

    // Advance well past reAlertMinutes to trigger the re-alert interval.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 30_000 + 1);
    });

    // Re-alert must also be silent because sound:false.
    expect(sounds.playTone).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Test 6: hydrate seeds lastAlertRef — no immediate re-alert on first tick
  // -------------------------------------------------------------------------
  it('hydrated unread item does NOT re-alert on first tick when lastAlertedAt is recent', async () => {
    vi.useFakeTimers();

    // Pre-seed settings so the re-alert timer has config immediately
    useNotificationStore.setState({ items: [], settings: BILL_ASKED_SETTINGS, unreadCount: 0 });
    notifApi.fetchSettings.mockResolvedValue(BILL_ASKED_SETTINGS);

    // The item was last alerted "now" (fake clock T=0)
    const nowMs = Date.now();
    const recentItem = {
      _id: 'h1',
      type: 'bill_asked',
      status: 'unread',
      refId: 'ord-h1',
      lastAlertedAt: new Date(nowMs).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    };
    notifApi.fetchNotifications.mockResolvedValue([recentItem]);

    renderHook(() => useNotifications('r1'));

    // Flush async so hydrate + seed run
    await flushAsync();

    // Item should be in the store
    expect(useNotificationStore.getState().items).toHaveLength(1);

    // No tone from on-arrival (item was hydrated, not a notification:new event)
    expect(sounds.playTone).not.toHaveBeenCalled();

    // Advance 30 s — one re-alert tick fires, but elapsed from lastAlertedAt = 30 s < 2 min
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000 + 1);
    });

    // Still no tone — reAlertMinutes (2 min) has not elapsed yet
    expect(sounds.playTone).not.toHaveBeenCalled();

    // Advance past 2 min total (another 90 s + 30 s safety)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000 + 30_000 + 1);
    });

    // Now re-alert should fire (2 min + some seconds have elapsed since lastAlertedAt)
    expect(sounds.playTone).toHaveBeenCalledTimes(1);
    expect(sounds.playTone).toHaveBeenCalledWith('rising', { volume: 0.7 });
  });

  // -------------------------------------------------------------------------
  // Test 7: re-alert does NOT play when muteAll:true
  // -------------------------------------------------------------------------
  it('does NOT re-play tone when muteAll is true', async () => {
    vi.useFakeTimers();

    useNotificationStore.setState({ items: [], settings: MUTE_ALL_SETTINGS, unreadCount: 0 });
    notifApi.fetchSettings.mockResolvedValue(MUTE_ALL_SETTINGS);

    const { result } = renderHook(() => useNotifications('r1'));
    await flushAsync();
    expect(result.current.settings).not.toBeNull();

    const doc = { _id: 'n6', type: 'bill_asked', status: 'unread', refId: 'ord6' };

    act(() => {
      fakeSocket._emit('notification:new', doc);
    });

    // On-arrival play suppressed by muteAll.
    expect(sounds.playTone).not.toHaveBeenCalled();

    // Advance well past reAlertMinutes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 30_000 + 1);
    });

    // Re-alert must also be silent because muteAll:true.
    expect(sounds.playTone).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------
  // BUG-009 (bug tracker): "Mark All read is not working ... msg counts
  // and all msgs shown as still unread". Root cause: POST /read-all is
  // deliberately gated behind the Settings module for a restricted staff
  // member (notificationsAccess.test.js explains why — it clears the
  // whole team's shared feed, not just the caller's own view) and returns
  // a 403 for someone without that tick. But the client applied the
  // "read" state OPTIMISTICALLY and then swallowed the failure with
  // `.catch(() => {})` — so the badge/list looked cleared for a moment,
  // reverted on the next reload (since the server never actually wrote
  // it), and the person saw no explanation either way. Now: roll back the
  // optimistic update and surface the server's error on failure.
  // ---------------------------------------------------------------------
  it('markAllRead rolls back and surfaces the error when the server refuses (BUG-009)', async () => {
    const items = [{ _id: 'n1', type: 'bill_asked', status: 'unread', refId: 'ord1' }];
    notifApi.fetchNotifications.mockResolvedValue(items);
    notifApi.markAllRead.mockRejectedValue({ response: { data: { error: 'Your account does not have access to this area.' } } });

    const { result } = renderHook(() => useNotifications('r1'));
    await waitFor(() => expect(result.current.unreadCount).toBe(1));

    act(() => { result.current.markAllRead(); });

    // Rolled back — the server refused, so it must not read "cleared".
    await waitFor(() => expect(result.current.unreadCount).toBe(1));
    expect(result.current.items[0].status).toBe('unread');
    await waitFor(() => expect(result.current.error).toMatch(/does not have access/i));
  });

  it('markAllRead clears the error and stays cleared on success', async () => {
    const items = [{ _id: 'n1', type: 'bill_asked', status: 'unread', refId: 'ord1' }];
    notifApi.fetchNotifications.mockResolvedValue(items);
    notifApi.markAllRead.mockResolvedValue({});

    const { result } = renderHook(() => useNotifications('r1'));
    await waitFor(() => expect(result.current.unreadCount).toBe(1));

    act(() => { result.current.markAllRead(); });

    expect(result.current.unreadCount).toBe(0);
    await waitFor(() => expect(notifApi.markAllRead).toHaveBeenCalledWith('r1'));
    expect(result.current.error).toBe('');
  });
});
