// print-agent-desktop/src/hub/deviceRegistry.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = 'devices.json';

/**
 * Labels handed to devices, in order. Copied verbatim from the cloud's
 * `DEVICE_LABELS` (server/src/controllers/offline.controller.js) — I and O are skipped
 * so a label read off a printed slip is never confused with 1 and 0. The two lists MUST
 * stay identical: this file's whole job is to hand out letters from the same alphabet
 * the cloud does, without colliding with the ones it already issued.
 */
const DEVICE_LABELS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');

/** The first label not in `taken`; wraps to A1, B1… past 24 devices, same as the cloud. */
function nextLabel(taken) {
  for (const l of DEVICE_LABELS) if (!taken.has(l)) return l;
  for (let n = 1; n < 100; n += 1) {
    for (const l of DEVICE_LABELS) {
      const candidate = `${l}${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }
  return 'ZZ';
}

/**
 * The hub's own record of which device is which till, and how far each has counted today.
 *
 * WHY THIS EXISTS AT ALL. Spec §6: "The hub assigns the ref, not the device." Storage in
 * a browser is ORIGIN-scoped, and the hub is a different origin (http://<lan-ip>:7180)
 * from the cloud (https://…). So a tablet that has been punching as till "A" for months
 * arrives on the hub with an empty IndexedDB and a brand-new `deviceId` — an identity
 * the cloud has never seen and could not match even if it were reachable, which during
 * an outage it is not. Matching the tablet against `Restaurant.offlineDevices` by
 * `deviceId` therefore cannot work; the hub has to issue an identity of its own.
 *
 * The one invariant that makes this safe: LABELS ARE DISJOINT PER DEVICE. Because no two
 * tills can ever share a letter, no two tills can ever produce the same reference, and
 * the hub never has to arbitrate order numbers between them — which is precisely why the
 * design gets away with not minting real order numbers at all during an outage.
 *
 * SEEDED from `snapshot.offlineDevices` (the labels the cloud has already issued) so a
 * letter this hub hands out during the outage cannot collide with one printed on a slip
 * before it. A deviceId the cloud already knows keeps the cloud's letter rather than
 * being given a second identity.
 *
 * Durability follows snapshotStore.js exactly — a temp file with a unique name, written
 * then renamed, mode 0o600 — so a power cut leaves either the whole previous registry or
 * the whole new one, never a truncated JSON document. It is small (one row per till) and
 * rewritten whole on every change, unlike the op-log, which is append-only because it
 * grows all shift.
 *
 * @param {object} opts
 * @param {string} opts.dir where devices.json lives (the snapshot dir)
 * @param {() => Array<{deviceId?: string, label?: string}>} [opts.snapshotDevices]
 *   the cloud's `offlineDevices`, read LAZILY on each assignment so a snapshot that
 *   refreshes mid-shift is respected without rebuilding the registry.
 */
export function createDeviceRegistry({ dir, snapshotDevices = () => [] }) {
  const file = path.join(dir, FILE);

  /** deviceId → { label, day, seq } */
  let devices = new Map();

  const load = () => {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return; // absent, unreadable or half-written — start empty, same as a new hub
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.devices || typeof parsed.devices !== 'object') return;
    for (const [deviceId, row] of Object.entries(parsed.devices)) {
      if (!deviceId || !row || typeof row.label !== 'string' || !row.label) continue;
      devices.set(deviceId, {
        label: row.label,
        day: typeof row.day === 'string' ? row.day : null,
        seq: Number.isFinite(Number(row.seq)) ? Number(row.seq) : 0,
      });
    }
  };

  const persist = () => {
    const body = { devices: Object.fromEntries(devices) };
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = path.join(dir, `${FILE}.${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // A Windows EPERM/EBUSY (an indexer holding the file open for an instant) must
      // never throw out of a punch: this process also does every store's printing and
      // there is no uncaughtException handler above it. The in-memory map is already
      // correct, so the shift carries on; the worst case is that a restart re-reads an
      // older row and re-issues a number this device has already used — a duplicate
      // slip reference, which is bad, but strictly less bad than the agent dying
      // mid-service and the whole shop losing its tickets.
    }
  };

  /** Labels the cloud has already issued, plus every one this hub has handed out. */
  const takenLabels = () => {
    const taken = new Set();
    for (const d of (snapshotDevices() || [])) if (d?.label) taken.add(String(d.label));
    for (const row of devices.values()) taken.add(row.label);
    return taken;
  };

  load();

  return {
    /**
     * This device's label, assigning one on first sight.
     *
     * A deviceId the CLOUD already knows adopts the cloud's own letter — that device is
     * not a new till, it is the same till the cloud already named, and giving it a
     * second letter would be exactly the double-identity this design avoids.
     */
    labelFor(deviceId) {
      const id = String(deviceId || '');
      if (!id) return null;
      const held = devices.get(id);
      if (held) return held.label;

      const known = (snapshotDevices() || []).find((d) => d?.deviceId && String(d.deviceId) === id && d.label);
      const label = known ? String(known.label) : nextLabel(takenLabels());
      devices.set(id, { label, day: null, seq: 0 });
      persist();
      return label;
    },

    /**
     * The next reference for this device on `businessDay`, e.g. "A-3".
     *
     * The counter resets per business day so the reference stays short and reads
     * naturally against the day's orders — the same rule `nextOfflineRef` applies on
     * the device when it is NOT on a hub (client/src/services/offlineDeviceLabel.js).
     */
    nextRef(deviceId, businessDay) {
      const label = this.labelFor(deviceId);
      if (!label) return null;
      const row = devices.get(String(deviceId));
      const day = businessDay || 'unknown';
      row.seq = row.day === day ? (Number(row.seq) || 0) + 1 : 1;
      row.day = day;
      persist();
      return `${label}-${row.seq}`;
    },

    /** Every till this hub knows, for diagnostics and tests. */
    all() {
      return [...devices.entries()].map(([deviceId, row]) => ({ deviceId, ...row }));
    },
  };
}
