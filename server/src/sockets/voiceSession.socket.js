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
export function attachVoiceSession(socket, { staffId, restaurantId, sessions }) {
  socket.on('voice:register', async ({ deviceId, stationName = null } = {}) => {
    // No deviceId means we cannot tell two of this person's devices apart, and
    // an unaddressable session is worse than none.
    if (!deviceId) return;
    socket.join(`staff:${staffId}`);
    await sessions.upsert({ restaurantId, staffId, deviceId, stationName });
  });

  socket.on('voice:status', async ({ status } = {}) => {
    if (!SESSION_STATUSES.includes(status)) return;
    await sessions.setStatus({ restaurantId, staffId, status });
  });

  socket.on('disconnect', async () => {
    await sessions.markDisconnected({ restaurantId, staffId });
  });
}

/**
 * Mongo-backed store used in production. Kept beside the wiring rather than in
 * the model so the socket layer owns its own persistence shape.
 */
export function createVoiceSessionStore(StaffVoiceSession) {
  return {
    async upsert({ restaurantId, staffId, deviceId, stationName }) {
      await StaffVoiceSession.findOneAndUpdate(
        { staffId, deviceId },
        {
          $set: {
            restaurantId, staffId, deviceId, stationName,
            disconnectedAt: null, connectedAt: new Date(),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    },
    async setStatus({ staffId, status }) {
      await StaffVoiceSession.updateMany({ staffId, disconnectedAt: null }, { $set: { status } });
    },
    async markDisconnected({ staffId }) {
      // 'away' rather than deleting: an open question needs to know the person
      // is gone so it can escalate instead of waiting forever.
      await StaffVoiceSession.updateMany(
        { staffId, disconnectedAt: null },
        { $set: { disconnectedAt: new Date(), status: 'away' } },
      );
    },
  };
}
