import { SESSION_STATUSES } from '../models/StaffVoiceSession.js';

/**
 * Turns an authenticated staff socket into an addressable voice session.
 *
 * `staff:${staffId}` is the address Chotu whispers to. The unit here is a
 * PERSON, not a browser tab — that is the whole point of the spine, and why
 * this is separate from the screen:register rooms next door, which address a
 * surface.
 *
 * The store is injected so this stays testable without Mongo.
 */
/**
 * The longest a routine whisper is held back. The device reports how long its
 * clip runs, but a deferral longer than a breath is worse than an overlap:
 * "table 4 ready" waiting is food going cold, and a wrong or hostile number
 * from a device must not be able to mute Chotu.
 */
export const MAX_SPEAKING_MS = 8000;

export function attachVoiceSession(socket, {
  staffId, restaurantId, sessions, prefs = null,
  /** whisper.service.js — `{ markSpeaking, flushDeferred }`. Without it this is inert. */
  speaking = null,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  /** The device THIS socket registered, if any — a dashboard tab registers none. */
  let registeredDeviceId = null;
  let flushTimer = null;

  socket.on('voice:register', async ({ deviceId, stationName = null } = {}) => {
    // No deviceId means we cannot tell two of this person's devices apart, and
    // an unaddressable session is worse than none.
    if (!deviceId) return;
    registeredDeviceId = deviceId;
    socket.join(`staff:${staffId}`);
    await sessions.upsert({ restaurantId, staffId, deviceId, stationName });
    // The person's own output choice, so a shared phone speaks the way whoever is
    // logged in wants it.
    if (prefs) {
      const output = await prefs.get({ restaurantId, staffId }).catch(() => 'auto');
      socket.emit('voice:prefs', { output });
    }
  });

  socket.on('voice:status', async ({ status } = {}) => {
    if (!SESSION_STATUSES.includes(status)) return;
    await sessions.setStatus({ restaurantId, staffId, status });
  });

  /**
   * F2 (#179): the missing middle of the deferral rule. whisper.service.js has
   * always had `markSpeaking`, `isSpeaking` and the deferred queue, and nothing
   * called them; the device has always emitted this event, and nothing listened.
   * Two lines at once in one earpiece is unintelligible, and a swallowed "table
   * 4 ready" is worse than a late one — so a routine whisper waits here, and an
   * urgent one still goes straight through (whisper.service.js decides that).
   */
  socket.on('voice:speaking', ({ forMs } = {}) => {
    if (!speaking) return;
    const asked = Number(forMs);
    if (!Number.isFinite(asked) || asked < 0) return;
    const ms = Math.min(asked, MAX_SPEAKING_MS);
    speaking.markSpeaking(staffId, ms);

    if (flushTimer) { clearTimer(flushTimer); flushTimer = null; }
    // The device finished early — a clip shorter than it guessed.
    if (ms === 0) { void speaking.flushDeferred(staffId); return; }
    // Deliberately past the window, not on its edge: isSpeaking() compares
    // speakingUntil to now, so a flush at the boundary sees the person still
    // speaking, returns 0, and the queue sits there until the next whisper.
    flushTimer = setTimer(() => {
      flushTimer = null;
      void speaking.flushDeferred(staffId);
    }, ms + 50);
  });

  socket.on('disconnect', async () => {
    if (flushTimer) { clearTimer(flushTimer); flushTimer = null; }
    // Every staff socket carries this listener — the person's dashboard tabs too.
    // Only the socket that registered a voice session may end it, and only its
    // own device's: a laptop tab reloading used to mark the phone in the apron
    // 'away', and Chotu then routed every ticket around a chef who was right there.
    if (!registeredDeviceId) return;
    await sessions.markDisconnected({ restaurantId, staffId, deviceId: registeredDeviceId });
  });
}

/**
 * Mongo-backed store used in production. Kept beside the wiring rather than in
 * the model so the socket layer owns its own persistence shape.
 */
export function createVoiceSessionStore(StaffVoiceSession) {
  return {
    async upsert({ restaurantId, staffId, deviceId, stationName }) {
      const prev = await StaffVoiceSession.findOne({ staffId, deviceId }).select('status disconnectedAt').lean();
      const status = statusOnRegister(prev);
      await StaffVoiceSession.findOneAndUpdate(
        { staffId, deviceId },
        {
          $set: {
            restaurantId, staffId, deviceId, stationName,
            disconnectedAt: null, connectedAt: new Date(),
            ...(status ? { status } : {}),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    },
    async setStatus({ staffId, status }) {
      await StaffVoiceSession.updateMany({ staffId, disconnectedAt: null }, { $set: { status } });
    },
    async markDisconnected({ staffId, deviceId }) {
      // 'away' rather than deleting: an open question needs to know the person
      // is gone so it can escalate instead of waiting forever. One device only —
      // the person's other devices are still with them.
      await StaffVoiceSession.updateMany(
        { staffId, deviceId, disconnectedAt: null },
        { $set: { disconnectedAt: new Date(), status: 'away' } },
      );
    },
  };
}

/**
 * Pure: the status to set when a device (re)registers, or null to leave it.
 *
 * 'away' written by a disconnect is the system's guess, and the device coming
 * back disproves it — restore 'free'. A status the person declared ('break',
 * or 'away' while still connected) is theirs and survives a reconnect.
 */
export function statusOnRegister(prev) {
  if (!prev) return null; // new session: the schema default applies
  if (prev.disconnectedAt && prev.status === 'away') return 'free';
  return null;
}
