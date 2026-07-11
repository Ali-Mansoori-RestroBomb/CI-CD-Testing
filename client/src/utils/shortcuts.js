// Navigation shortcuts: `g` then a letter jumps to a page. Per-user, localStorage-backed,
// customizable. Pure helpers — no React, so they're unit-testable.

// Default chord letter per route. Fast POS is /take-order (restro) or /qsr-pos (cafe/qsr).
export const DEFAULT_CHORDS = {
  '/dashboard': 'd',
  '/orders': 'o',
  '/kitchen': 'k',
  '/menu': 'm',
  '/cash-register': 'c',
  '/inventory': 'i',
  '/table-map': 't',
  '/reports': 'r',
  '/take-order': 'p',
  '/qsr-pos': 'p',
};

const storageKey = (userId) => `rb_shortcuts_${userId || 'anon'}`;

// Overrides map: { [route]: letter }. A route mapped to '' means "cleared" (no chord).
export function loadCustom(userId) {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(userId)) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}
export function saveCustom(userId, map) {
  try { localStorage.setItem(storageKey(userId), JSON.stringify(map || {})); } catch { /* quota — non-critical */ }
}
export function resetCustom(userId) {
  try { localStorage.removeItem(storageKey(userId)); } catch { /* non-critical */ }
}

// Effective letter for a route: an override (including '' = cleared) wins over the default.
export function effectiveLetter(route, custom) {
  if (custom && Object.prototype.hasOwnProperty.call(custom, route)) return custom[route] || null;
  return DEFAULT_CHORDS[route] || null;
}

// { letter -> route } over the visible routes; first route to claim a letter wins a clash.
export function buildKeyMap(routes, custom) {
  const map = {};
  for (const r of routes || []) {
    const l = effectiveLetter(r, custom);
    if (l && !map[l]) map[l] = r;
  }
  return map;
}

// If `letter` is already used by a DIFFERENT visible route, return that route; else null.
export function conflictFor(route, letter, routes, custom) {
  if (!letter) return null;
  for (const r of routes || []) {
    if (r === route) continue;
    if (effectiveLetter(r, custom) === letter) return r;
  }
  return null;
}
