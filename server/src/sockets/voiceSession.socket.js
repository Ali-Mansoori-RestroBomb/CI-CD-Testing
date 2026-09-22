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
export function attachVoiceSession(socket, { staffId, restaurantId, sessions, prefs = null }) {
  /** The device THIS socket registered, if any — a dashboard tab registers none. */
  let registeredDeviceId = null;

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

  socket.on('disconnect', async () => {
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
