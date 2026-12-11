/**
 * Turn idempotency (C1, decided in #172). The device mints a turn id and reuses
 * it on every retry; this is what recognises the retry.
 *
 * `begin` claims the id. A finished turn is replayed — the stored response,
 * nothing applied again. One still running is reported in flight, so the device
 * waits and retries rather than racing it. A claim left pending by a crashed
 * request is taken over once it is older than `staleMs`.
 */
export function makeTurnLog({ VoiceTurn, now = () => new Date(), staleMs = 60 * 1000 }) {
  async function begin(restaurantId, deviceId, turnId) {
    try {
      await VoiceTurn.create({ restaurantId, deviceId, turnId });
      return { state: 'fresh' };
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
    const row = await VoiceTurn.findOne({ restaurantId, deviceId, turnId }).lean();
    if (!row) return begin(restaurantId, deviceId, turnId); // expired in between
    if (row.status === 'done') return { state: 'replay', response: row.response };
    if (now() - row.updatedAt > staleMs) {
      const took = await VoiceTurn.findOneAndUpdate(
        { _id: row._id, status: 'pending', updatedAt: row.updatedAt },
        { $set: { updatedAt: now() } },
        { new: true, timestamps: false },
      ).lean();
      if (took) return { state: 'fresh' };
    }
    return { state: 'in_flight' };
  }

  async function finish(restaurantId, deviceId, turnId, response) {
    await VoiceTurn.updateOne({ restaurantId, deviceId, turnId }, { $set: { status: 'done', response } });
  }

  /** The turn failed before anything was applied; let a retry run it fresh. */
  async function drop(restaurantId, deviceId, turnId) {
    await VoiceTurn.deleteOne({ restaurantId, deviceId, turnId, status: 'pending' });
  }

  return { begin, finish, drop };
}
