import axios from '../api/axiosInstance.js';
import { idbGet, idbSet } from './offlineDb.js';
import { getDeviceId } from './offlineDevice.js';
import { useAuthStore } from '../store/authStore.js';

/**
 * This device's short label (A, B, C…) and its per-day offline counter.
 *
 * Replaces offlineLease.js. A lease reserved contiguous blocks of order, token and
 * invoice numbers by advancing the live server counters — reserving 200 tokens moved the
 * day's first customer to #201, and because leases were never expired the permanent ORD
 * sequence inflated for ever. A label reserves nothing.
 *
 * An offline order is labelled "A-3" and keeps that for ever; its real orderNumber and
 * tokenNumber are assigned server-side at replay, from the live sequence.
 */
const KEY = 'device-label';

let cache = null;
async function load() { if (cache === null) cache = await idbGet('meta', KEY); return cache; }
async function save(v) { cache = v; await idbSet('meta', KEY, v); }

const restaurantId = () => useAuthStore.getState().user?.restaurantId;

/**
 * Fetch this device's label if we don't have one. Safe to call on every load: it is one
 * idempotent request that is skipped entirely once the label is cached, and it reserves
 * nothing, so an outlet that never goes offline pays nothing for it.
 *
 * A device cannot punch offline before it has been online at least once (it needs auth and
 * a cached menu), so there is no cold-start hole here.
 */
export async function ensureDeviceLabel() {
  const held = await load();
  if (held?.label) return held.label;
  const rid = restaurantId();
  if (!rid) return null;
  try {
    const { data } = await axios.post(
      `/restaurants/${rid}/offline/device`,
      { deviceId: getDeviceId() },
      { _skipOfflineQueue: true },
    );
    if (!data?.label) return null;
    await save({ label: data.label, day: held?.day ?? null, seq: held?.seq ?? 0 });
    return data.label;
  } catch {
    return held?.label || null; // offline, 403 (feature off), or 410 (old route) — carry on
  }
}

export const deviceLabel = async () => (await load())?.label || null;

/**
 * The next offline reference for this device on `businessDay`, e.g. "A-3".
 *
 * The counter resets per business day so the reference stays short and reads naturally
 * against the day's orders. Returns null when the device has no label — the order is still
 * queued and still syncs, it just carries no offline reference.
 */
export async function nextOfflineRef(businessDay) {
  const held = await load();
  if (!held?.label) return null;
  const day = businessDay || 'unknown';
  const seq = held.day === day ? (Number(held.seq) || 0) + 1 : 1;
  await save({ ...held, day, seq });
  return `${held.label}-${seq}`;
}
