/** Health rules for paired kitchen screens. Pure. */
export const STALE_MS = 3 * 60 * 1000;

export function parseScreenAgent(ua = '') {
  const app = /RestroBombKDS\/(\d+\.\d+\.\d+)/.exec(ua || '');
  const wv = /Chrome\/(\d+)/.exec(ua || '');
  return { appVersion: app ? app[1] : null, webView: wv ? wv[1] : null };
}

export function isStale(lastSeenAt, now = Date.now(), ms = STALE_MS) {
  if (!lastSeenAt) return true;
  return now - new Date(lastSeenAt).getTime() > ms;
}

const parts = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
export function isOutdated(appVersion, latest) {
  if (!appVersion || !latest || latest === '0.0.0') return false;
  const a = parts(appVersion); const b = parts(latest);
  for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] < b[i]; }
  return false;
}
