import crypto from 'node:crypto';
import WhatsappInstance from '../../models/WhatsappInstance.js';

/** Unique per running process. Two processes never share a token, so the lease
 *  is what stops them opening a second Baileys socket for the same number. */
export const OWNER_TOKEN = crypto.randomUUID();
export const LEASE_TTL_MS = 60_000;
export const HEARTBEAT_MS = 20_000;

/**
 * Acquire (or renew) the connection lease for an instance. Returns true iff THIS
 * owner now holds a live lease. A lease is grabbable when it's unowned, already
 * ours, or stale (heartbeat older than the TTL).
 */
export async function acquireInstanceLease(instanceKey, ownerToken = OWNER_TOKEN, { ttlMs = LEASE_TTL_MS, now = Date.now() } = {}) {
  // Ensure the doc exists so the conditional update below has a row to match.
  await WhatsappInstance.updateOne(
    { instanceKey },
    { $setOnInsert: { instanceKey, purpose: instanceKey === 'platform' ? 'platform' : 'restaurant' } },
    { upsert: true },
  ).catch((e) => { if (e?.code !== 11000) throw e; });

  const staleBefore = new Date(now - ttlMs);
  const res = await WhatsappInstance.findOneAndUpdate(
    {
      instanceKey,
      $or: [
        { ownerToken: null },
        { ownerToken: { $exists: false } },
        { ownerToken },
        { ownerHeartbeatAt: null },
        { ownerHeartbeatAt: { $exists: false } },
        { ownerHeartbeatAt: { $lt: staleBefore } },
      ],
    },
    { $set: { ownerToken, ownerHeartbeatAt: new Date(now) } },
    { new: true },
  ).lean();
  return !!res && res.ownerToken === ownerToken;
}

/** Extend the heartbeat for the instances this owner currently holds. */
export async function renewLeases(instanceKeys = [], ownerToken = OWNER_TOKEN, now = Date.now()) {
  if (!instanceKeys.length) return;
  await WhatsappInstance.updateMany(
    { instanceKey: { $in: instanceKeys }, ownerToken },
    { $set: { ownerHeartbeatAt: new Date(now) } },
  );
}

/** Release the lease (only if we own it) so another process can take over immediately. */
export async function releaseInstanceLease(instanceKey, ownerToken = OWNER_TOKEN) {
  await WhatsappInstance.updateOne(
    { instanceKey, ownerToken },
    { $set: { ownerToken: null } },
  );
}
