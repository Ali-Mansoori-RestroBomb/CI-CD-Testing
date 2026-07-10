import axios from '../api/axiosInstance.js';
import { idbGet, idbSet } from './offlineDb.js';
import { getDeviceId } from './offlineDevice.js';
import { useAuthStore } from '../store/authStore.js';

// The device's reserved number ranges + local cursors. Fetched while online (must be
// provisioned BEFORE going offline). Unused leased numbers stay reserved — GST allows
// documented gaps; the server's generators skip past any active lease.
const KEY = 'lease';
const REFILL_THRESHOLD = 20;
const LEASE_SIZE = 200;

let cache = null;
async function load() { if (cache === null) cache = await idbGet('meta', KEY); return cache; }
async function save(l) { cache = l; await idbSet('meta', KEY, l); }

const orderRemaining = (l) => (l ? l.order.end - l.order.cursor + 1 : 0);
const restaurantId = () => useAuthStore.getState().user?.restaurantId;

/** Fetch/refresh a lease when online + running low. No-op (keeps existing) when offline. */
export async function ensureLease(force = false) {
  const l = await load();
  if (!force && l && orderRemaining(l) > REFILL_THRESHOLD) return l;
  const rid = restaurantId();
  if (!rid) return l;
  try {
    const { data } = await axios.post(
      `/restaurants/${rid}/offline/leases`,
      { deviceId: getDeviceId(), size: LEASE_SIZE },
      { _skipOfflineQueue: true },
    );
    const fresh = {
      leaseId: data.leaseId,
      order: { start: data.orderNumberRange.start, end: data.orderNumberRange.end, cursor: data.orderNumberRange.start },
      token: { start: data.tokenNumberRange.start, end: data.tokenNumberRange.end, cursor: data.tokenNumberRange.start },
      invoice: { start: data.invoiceNumberRange.start, end: data.invoiceNumberRange.end, cursor: data.invoiceNumberRange.start },
    };
    await save(fresh);
    return fresh;
  } catch {
    return l; // offline / error — keep whatever we have
  }
}

async function take(kind, fmt) {
  const l = await load();
  if (!l || l[kind].cursor > l[kind].end) return null; // exhausted
  const n = l[kind].cursor;
  l[kind].cursor += 1;
  await save(l);
  return fmt(n);
}

export const nextOrderNumber = () => take('order', (n) => `ORD-${String(n).padStart(4, '0')}`);
export const nextToken = () => take('token', (n) => n);
export const nextInvoiceNumber = () => take('invoice', (n) => String(n).padStart(6, '0'));
export const leaseId = async () => (await load())?.leaseId || null;
export const leaseRemaining = async () => orderRemaining(await load());
