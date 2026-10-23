/**
 * The seam between the staff screens and the Android shell that hosts them.
 *
 * The shell exposes `window.RbStaff` as a WebMessageListener scoped to the server
 * origin (androidx.webkit addWebMessageListener), not as a global JavaScript
 * interface. It speaks request/reply over postMessage: we send
 * `{ id, type: 'getLocation' | 'getPushToken' }` as a JSON string and the shell
 * replies `{ id, result }` where `result` is the string the old synchronous methods
 * returned (location JSON, or the push token). Outside the shell (a plain browser,
 * tests) `window.RbStaff` is absent and everything falls back to web APIs or no-ops.
 *
 * Why native location when the browser has one: the shell can see whether the
 * fix came from a mock provider (`isMock`); a web page cannot.
 */
const bridge = () => (typeof window !== 'undefined' ? window.RbStaff : undefined);
const hasBridge = (b) => !!b && typeof b.postMessage === 'function';

// Slightly above the shell's own 8 s location wait.
const REPLY_TIMEOUT_MS = 9000;

let nextId = 1;
const pending = new Map();

function onReply(event) {
  let msg;
  try { msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
  const entry = msg && pending.get(msg.id);
  if (!entry) return;
  pending.delete(msg.id);
  clearTimeout(entry.timer);
  entry.resolve(msg.result);
}

/** Asks the shell and resolves the reply's `result`; rejects on timeout. */
function ask(native, type) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    native.onmessage = onReply;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('bridge_timeout')); }, REPLY_TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try { native.postMessage(JSON.stringify({ id, type })); } catch (err) {
      pending.delete(id); clearTimeout(timer); reject(err);
    }
  });
}

/** Resolves `{ lat, lng, accuracy, isMock }`; rejects when no fix can be had. */
export function getLocation() {
  const native = bridge();
  if (hasBridge(native)) {
    return ask(native, 'getLocation').then((raw) => {
      const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!p || !Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) {
        throw new Error('no_location');
      }
      return {
        lat: Number(p.lat), lng: Number(p.lng),
        accuracy: Number.isFinite(Number(p.accuracy)) ? Number(p.accuracy) : null,
        isMock: p.isMock === true,
      };
    });
  }
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('no_location')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null, isMock: false,
      }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** Registers this phone for push through the shell. No shell, no token, no-op. */
export async function registerPush(register) {
  const native = bridge();
  if (!hasBridge(native)) return null;
  try {
    const token = await ask(native, 'getPushToken');
    if (!token) return null;
    await register(String(token));
    return String(token);
  } catch {
    return null;
  }
}
