// Stable per-browser device id (used to scope number leases + tag offline ops).
const KEY = 'rb-device-id';

export function getDeviceId() {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = (crypto?.randomUUID?.() || `dev-${Date.now()}-${Math.floor(Math.random() * 1e9)}`);
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return 'dev-unknown';
  }
}
