/**
 * useNotifications(restaurantId)
 *
 * Wires together the notification store, socket events, API hydration, and
 * the re-alert timer into a single hook.
 *
 * Returns:
 *   { items, unreadCount, settings, markRead, markAllRead, muted, setMuted, error }
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNotificationStore } from '../store/notificationStore.js';
import { playTone, isMuted, setMuted as setSoundMuted } from '../services/notificationSounds.js';
import { shouldPlayAlertTone } from './notificationAlert.js';
import { startRing, stopRing } from '../services/ringAlert.js';
import { useAuthStore } from '../store/authStore.js';
import * as notifApi from '../api/notifications.js';
import { useSocket } from './useSocket.js';

const RE_ALERT_INTERVAL_MS = 30_000;

export function useNotifications(restaurantId) {
  // Who is signed in on THIS device — used to stay silent for the ID that
  // punched the order while every other session still beeps.
  const currentUserId = useAuthStore((st) => st.user?.id);
  // Ref so the long-lived re-alert interval never reads a stale user id.
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const socket = useSocket();

  // Store selectors — each selector is stable so the hook re-renders only on change.
  const items       = useNotificationStore((s) => s.items);
  const unreadCount = useNotificationStore((s) => s.unreadCount);
  const settings    = useNotificationStore((s) => s.settings);
  const hydrate     = useNotificationStore((s) => s.hydrate);
  const addOne      = useNotificationStore((s) => s.addOne);
  const applyUpdate = useNotificationStore((s) => s.applyUpdate);
  const markReadLocal    = useNotificationStore((s) => s.markReadLocal);
  const markAllReadLocal = useNotificationStore((s) => s.markAllReadLocal);
  const setSettings      = useNotificationStore((s) => s.setSettings);

  // Local mirror of mute state so the UI re-renders when it changes.
  const [muted, setMutedState] = useState(() => isMuted());
  // Surfaces the reason markAllRead couldn't apply (BUG-009) — most commonly a
  // 403 for a staff member without the Settings tick (read-all is gated: it
  // clears the whole shared team feed, not just the caller's own view).
  const [error, setError] = useState('');

  // Tracks the last time a tone was played per notification _id.
  // Seeded when a notification:new event arrives (or when a re-alert fires).
  const lastAlertRef = useRef({});

  // -----------------------------------------------------------------------
  // Mount: hydrate items + settings from the API.
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!restaurantId) return;

    notifApi.fetchNotifications(restaurantId).then((list) => {
      hydrate(list ?? []);
      // Seed lastAlertRef from each hydrated unread item's lastAlertedAt (or createdAt)
      // so that the re-alert timer respects elapsed time rather than firing all at once
      // on the first tick after a page refresh.
      if (list) {
        for (const item of list) {
          if (item.status === 'unread') {
            lastAlertRef.current[item._id] = new Date(item.lastAlertedAt || item.createdAt).getTime();
          }
        }
      }
    }).catch(() => {});

    notifApi.fetchSettings(restaurantId).then((s) => {
      if (s) setSettings(s);
    }).catch(() => {});
  }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

  // -----------------------------------------------------------------------
  // Socket: subscribe to notification:new and notification:updated.
  // Re-run when socket or settings changes (settings drive the enabled check).
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!socket || !restaurantId) return;

    const onNew = (doc) => {
      const typeConfig = settings?.types?.[doc.type];

      // Respect per-type enabled flag (absent = enabled by default).
      if (typeConfig?.enabled === false) return;

      addOne(doc);

      // Seed last-alert time so the re-alert timer has a baseline.
      lastAlertRef.current[doc._id] = Date.now();

      // Visual alert always; the tone is suppressed on the session whose user
      // placed the order (they just pressed the button).
      if (shouldPlayAlertTone(doc, {
        userId: currentUserId,
        typeConfig,
        muteAll: settings?.muteAll,
        deviceMuted: isMuted(),
      })) {
        // `ring` means keep going until a person deals with it — a counter
        // order placed in the customer app is missed entirely by a half-second
        // chime during service. Off by default; only a type the owner has
        // switched on rings (NOTIFICATION_DEFAULTS).
        if (typeConfig?.ring === true) {
          startRing({ id: doc._id, ref: doc.refId, volume: typeConfig?.volume ?? 1 });
        } else {
          playTone(typeConfig?.tone ?? 'soft', { volume: typeConfig?.volume ?? 0.7 });
        }
      }
    };

    const onUpdated = (payload) => {
      applyUpdate(payload);
    };

    socket.on('notification:new', onNew);
    socket.on('notification:updated', onUpdated);

    return () => {
      socket.off('notification:new', onNew);
      socket.off('notification:updated', onUpdated);
      // A bell must never outlive the screen that started it. Without this a
      // navigation away leaves it ringing with nothing listening for the stop.
      stopRing();
    };
  }, [socket, restaurantId, settings, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  // -----------------------------------------------------------------------
  // Re-alert timer: every 30s, replay the tone for any unread item that
  // has a numeric reAlertMinutes and whose last-alert is old enough.
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!restaurantId) return;

    const id = setInterval(() => {
      // Read fresh store state inside the callback to avoid stale closures.
      const { items: current, settings: s } = useNotificationStore.getState();
      if (s?.muteAll || isMuted()) return;

      const now = Date.now();
      for (const item of current) {
        if (item.status !== 'unread') continue;

        const typeConfig = s?.types?.[item.type];
        if (typeConfig?.enabled === false) continue;
        if (typeConfig?.sound === false) continue;
        const reAlertMinutes = typeConfig?.reAlertMinutes;
        if (reAlertMinutes == null) continue;

        const lastAlert = lastAlertRef.current[item._id] ?? 0;
        if (now - lastAlert >= reAlertMinutes * 60_000) {
          lastAlertRef.current[item._id] = now;
          // Same rule as the initial alert — do not nag the person who punched
          // it. Latent while order_punched defaults to no re-alert, but live the
          // moment an owner sets one.
          if (shouldPlayAlertTone(item, {
            userId: currentUserIdRef.current,
            typeConfig,
            muteAll: s?.muteAll,
            deviceMuted: isMuted(),
          })) {
            playTone(typeConfig?.tone ?? 'soft', { volume: typeConfig?.volume ?? 0.7 });
          }
        }
      }
    }, RE_ALERT_INTERVAL_MS);

    return () => clearInterval(id);
  }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

  // -----------------------------------------------------------------------
  // Public actions
  // -----------------------------------------------------------------------
  const markRead = useCallback((notifId) => {
    // Answering the bell is what stops it. Scoped to this id, so clearing an old
    // notification cannot silence an order that arrived a second ago.
    stopRing({ id: notifId });
    markReadLocal(notifId);
    notifApi.markRead(restaurantId, notifId).catch(() => {});
    delete lastAlertRef.current[notifId];
  }, [markReadLocal, restaurantId]);

  // BUG-009: this used to apply the "read" state optimistically and swallow
  // any failure with `.catch(() => {})`. A restricted staff member (no
  // Settings tick — read-all clears the shared team feed, not just their own
  // view, see notificationsAccess.test.js) got a 403 that never reached them:
  // the badge/list looked cleared for a moment, then reverted on the next
  // reload because the server never actually wrote it, with no explanation
  // either way. Now: roll back to what it actually was, and say why.
  const markAllRead = useCallback(() => {
    stopRing();
    const prevItems = useNotificationStore.getState().items;
    markAllReadLocal();
    setError('');
    notifApi.markAllRead(restaurantId)
      .then(() => { lastAlertRef.current = {}; })
      .catch((e) => {
        hydrate(prevItems);
        setError(e?.response?.data?.error || 'Could not mark all as read. Please try again.');
      });
  }, [markAllReadLocal, hydrate, restaurantId]);

  const handleSetMuted = useCallback((bool) => {
    setSoundMuted(bool);
    setMutedState(bool);
  }, []);

  return {
    items,
    unreadCount,
    settings,
    markRead,
    markAllRead,
    muted,
    setMuted: handleSetMuted,
    error,
  };
}
