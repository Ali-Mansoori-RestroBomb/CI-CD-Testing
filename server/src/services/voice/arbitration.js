/**
 * Per-device single-listener arbitration (parent spec §5). Pure, in-memory.
 * One active voice listener per (restaurantId, deviceId); the owning surface is
 * recorded. Cross-device coordination is by socket events elsewhere — this
 * registry only guarantees a single owner per physical device.
 */
export function createArbitrationRegistry() {
  const owners = new Map(); // key `${restaurantId}::${deviceId}` -> surface

  const key = (restaurantId, deviceId) => `${restaurantId}::${deviceId}`;

  function acquire({ restaurantId, deviceId, surface }) {
    const k = key(restaurantId, deviceId);
    const held = owners.get(k);
    if (held && held !== surface) return { ok: false, heldBy: held };
    owners.set(k, surface);
    return { ok: true };
  }

  function release({ restaurantId, deviceId, surface }) {
    const k = key(restaurantId, deviceId);
    if (owners.get(k) !== surface) return { ok: false };
    owners.delete(k);
    return { ok: true };
  }

  function isOwner({ restaurantId, deviceId, surface }) {
    return owners.get(key(restaurantId, deviceId)) === surface;
  }

  function currentOwner({ restaurantId, deviceId }) {
    return owners.get(key(restaurantId, deviceId)) || null;
  }

  return { acquire, release, isOwner, currentOwner };
}
